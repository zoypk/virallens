import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { conversationListSchema, librarySchema, publicConfigSchema, type Answer } from "../shared/api.js";
import { sources, type ExternalCase, type ExternalSource } from "./external-eval-cases.js";
import { liveApp, LiveAppHttpError } from "./live-app.js";

const maxSourceBytes = 20 * 1024 * 1024;
const maxSourcePages = 200;
const minimumChatIntervalMs = 4_200;

async function download(source: ExternalSource) {
  assert.ok(source.bytes > 0 && source.bytes <= maxSourceBytes, "Source exceeds benchmark byte bounds");
  assert.ok(source.pages > 0 && source.pages <= maxSourcePages, "Source exceeds benchmark page bounds");
  const response = await fetch(source.url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  assert.ok(response.ok && response.body, `${source.filename} download returned ${response.status}`);
  const reader = response.body.getReader();
  const bytes = Buffer.alloc(source.bytes);
  let offset = 0;
  try {
    assert.match(response.headers.get("content-type") ?? "", /^application\/pdf(?:;|$)/i, "Expected a PDF response");
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      assert.ok(offset + chunk.value.byteLength <= bytes.length, `${source.filename} exceeds its pinned size`);
      bytes.set(chunk.value, offset);
      offset += chunk.value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  assert.equal(offset, bytes.length, `${source.filename} differs from its pinned size`);
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-", "Missing PDF signature");
  assert.equal(createHash("sha256").update(bytes).digest("hex"), source.sha256, `${source.filename} SHA-256 mismatch`);
  return { source, bytes };
}

function normalize(text: string) {
  return text.replace(/[\s|]+/g, " ");
}

function evidencePages(expected: Extract<ExternalCase["expected"], { status: "answered" }>) {
  return [expected, ...(expected.otherPages ?? [])];
}

function grade(answer: Answer, expected: ExternalCase["expected"], documentId: string, version: number) {
  if (answer.status !== expected.status) return `Expected ${expected.status}`;
  if (expected.status === "abstained") {
    return answer.claims.length || answer.citations.length ? "Abstention included claims or citations" : undefined;
  }
  if (answer.citations.some((citation) => citation.documentId !== documentId || citation.version !== version)) {
    return "Cited the wrong document or version";
  }
  if (answer.claims.some(({ citationIds }) => !citationIds.length ||
    citationIds.some((id) => !answer.citations.some((citation) => citation.id === id)))) {
    return "A claim has missing or unresolved citations";
  }
  const matchingClaims = answer.claims.filter(({ text }) => expected.claim.test(text));
  if (!matchingClaims.length) return `Expected the fact and unit: ${expected.fact}`;
  const evidence = evidencePages(expected);
  if (!matchingClaims.some(({ citationIds }) => answer.citations.some((citation) =>
    citationIds.includes(citation.id) && evidence.some(({ page, excerpt }) =>
      citation.page === page && excerpt.test(normalize(citation.excerpt)))))) {
    return `Matching claim needs supporting text from physical page ${evidence.map(({ page }) => page).join(" or ")}`;
  }
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Unexpected error";
}

function caseMetadata(test: ExternalCase, source: ExternalSource) {
  const { id, question, after, expected } = test;
  return {
    case: id, file: source.filename, question, after, expectedStatus: expected.status, expectedFact: expected.fact,
    expectedPages: expected.status === "answered" ? evidencePages(expected).map(({ page }) => page) : [],
    nearMissPage: expected.status === "abstained" ? expected.nearMiss.page : undefined,
  };
}

async function runCase(app: ReturnType<typeof liveApp>, test: ExternalCase, source: ExternalSource,
  documentId: string, version: number, conversations: Map<string, string>, citationIds: Set<string>,
  paceChat: () => Promise<void>) {
  let answer: Answer | undefined;
  let elapsedMs: number | undefined;
  let httpStatus: number | undefined;
  let reason: string | undefined;
  let errored = false;
  try {
    const conversationId = test.after ? conversations.get(test.after) : await app.conversation(documentId);
    assert.ok(conversationId, `Follow-up needs a conversation from ${test.after}`);
    await paceChat();
    const start = performance.now();
    try {
      answer = await app.ask(conversationId, test.question);
    } finally {
      elapsedMs = Math.round(performance.now() - start);
    }
    conversations.set(test.id, conversationId);
    for (const { id } of answer.citations) citationIds.add(id);
    await app.verifyCitations(answer);
    reason = grade(answer, test.expected, documentId, version);
  } catch (error) {
    errored = true;
    reason = errorText(error);
    httpStatus = error instanceof LiveAppHttpError ? error.status : undefined;
  }
  console.log(JSON.stringify({
    ...caseMetadata(test, source), result: errored ? "error" : reason ? "fail" : "pass", expectedVersion: version,
    status: answer?.status, httpStatus: answer ? 200 : httpStatus, elapsedMs, reason,
    claims: answer?.claims.map(({ text, citationIds: ids }) => ({
      text, sources: ids.map((id) => answer.citations.findIndex((citation) => citation.id === id) + 1),
    })),
    citations: answer?.citations.map(({ displayName, version, page, excerpt, ocr }) => ({ displayName, version, page, excerpt, ocr })) ?? [],
  }));
  return !errored && !reason;
}

async function main() {
  const args = process.argv.slice(2);
  const sourcesOnly = args.length === 1 && args[0] === "--check-sources";
  const selected = args.length > 1 && args[0] === "--cases" ? new Set(args.slice(1)) : new Set<string>();
  assert.ok(sourcesOnly || selected.size || !args.length, "Usage: npm run test:external [-- --check-sources | -- --cases E01 E02]");
  assert.ok(sourcesOnly || process.env.RUN_EXTERNAL_EVAL === "1", "Set RUN_EXTERNAL_EVAL=1 to opt in to real provider calls");
  const origin = process.env.LIVE_APP_ORIGIN;
  assert.ok(sourcesOnly || origin, "Set LIVE_APP_ORIGIN to a running ViralLens instance");
  for (const id of selected) {
    assert.ok(sources.some(({ cases }) => cases.some((test) => test.id === id)), `Unknown case ${id}`);
  }
  const needed = sources.filter(({ cases }) => !selected.size || cases.some((test) => selected.has(test.id)));
  const planned = sources.filter(({ filename }) => needed.some((source) => source.filename === filename || source.replaces === filename))
    .map((source) => ({
      ...source,
      cases: source.cases.filter((test) => !selected.size || selected.has(test.id) ||
        source.cases.some(({ id, after }) => selected.has(id) && after === test.id) ||
        (needed.some(({ replaces }) => replaces === source.filename) && test.id === source.cases[0].id)),
    }));
  const files = await Promise.all(planned.map(download));
  for (const { source } of files) {
    console.log(JSON.stringify({ file: source.filename, source: source.url, sha256: source.sha256,
      bytes: source.bytes, pinnedPages: source.pages, replaces: source.replaces }));
  }
  if (sourcesOnly) {
    const { extractPdf } = await import("../server/rag/pdf.js");
    const { buildChunks } = await import("../server/rag/chunks.js");
    for (const { source, bytes } of files) {
      const { pages, warnings } = await extractPdf(bytes, maxSourcePages);
      assert.equal(pages.length, source.pages, "Extracted page count differs from source pin");
      const chunks = buildChunks(pages, 1200);
      console.log(JSON.stringify({ file: source.filename, pages: pages.length, chunks: chunks.length, warnings }));
      for (const { id, expected } of source.cases) {
        if (expected.status === "abstained") {
          const { page, excerpt } = expected.nearMiss;
          assert.ok(excerpt.test(normalize(pages[page - 1]?.text ?? "")), `${id} near-miss anchor missing from physical page ${page}`);
          console.log(JSON.stringify({ case: id, nearMissPage: page, matched: expected.fact }));
          continue;
        }
        const evidence = evidencePages(expected);
        for (const { page, excerpt } of evidence) {
          const anchor = page === expected.page && expected.pageAnchor ? expected.pageAnchor : excerpt;
          assert.ok(anchor.test(normalize(pages[page - 1]?.text ?? "")),
            `${id} expected source anchor missing from physical page ${page}`);
        }
        assert.ok(chunks.some((chunk) => evidence.some(({ page, excerpt }) =>
          page === chunk.page && excerpt.test(normalize(chunk.text)))), `${id} has no chunk that can supply the expected evidence`);
        console.log(JSON.stringify({ case: id, physicalPages: evidence.map(({ page }) => page), matched: expected.fact }));
      }
    }
    return;
  }

  assert.ok(origin);
  const app = liveApp(new URL(origin).origin);
  const { aiConfigured, limits } = publicConfigSchema.parse(await app.json("/api/limits"));
  assert.equal(aiConfigured, true, "The running application needs real Workers AI credentials");
  console.log(JSON.stringify({ origin: new URL(origin).origin, startedAt: new Date().toISOString(), limits }));
  const plannedLibrary = new Map<string, number>();
  for (const { source } of files) {
    assert.ok(source.bytes <= limits.maxUploadBytes && source.pages <= limits.maxPdfPages,
      `${source.filename} exceeds application file limits`);
    if (source.replaces) plannedLibrary.delete(source.replaces);
    plannedLibrary.set(source.filename, source.bytes);
    assert.ok(plannedLibrary.size <= limits.maxDocumentsPerUser &&
      [...plannedLibrary.values()].reduce((sum, bytes) => sum + bytes, 0) <= limits.maxBytesPerUser,
    "Corpus exceeds application account limits");
  }

  let passed = 0;
  let signedIn = false;
  let cleanupErrors = 0;
  let nextChat = 0;
  const uploads = new Map<string, { id: string; version: number }>();
  const conversations = new Map<string, string>();
  const citationIds = new Set<string>();
  async function paceChat() {
    const delay = nextChat - performance.now();
    if (delay > 0) await sleep(delay);
    nextChat = performance.now() + minimumChatIntervalMs;
  }

  try {
    await app.signUp("external-eval", "External PDF evaluation");
    signedIn = true;
    for (const { source, bytes } of files) {
      let documentId: string;
      const replaced = source.replaces ? uploads.get(source.replaces) : undefined;
      const version = replaced ? replaced.version + 1 : 1;
      const start = performance.now();
      try {
        assert.ok(!source.replaces || replaced, `Cannot replace missing upload ${source.replaces}`);
        documentId = await app.upload(source.filename, bytes, replaced?.id);
        uploads.set(source.filename, { id: documentId, version });
        if (replaced) {
          assert.equal(documentId, replaced.id, "Replacement changed document identity");
          await app.request(`/api/documents/${documentId}/file?version=${replaced.version}`, "GET", undefined, 404);
          await app.request(`/api/documents/${documentId}/pages/1?version=${replaced.version}`, "GET", undefined, 404);
          const threads = conversationListSchema.parse(await app.json("/api/conversations"));
          assert.equal(threads.conversations.length, 0, "Replacement left stale conversations");
          for (const id of new Set(conversations.values())) {
            await app.request(`/api/conversations/${id}`, "GET", undefined, 404);
          }
          for (const id of citationIds) await app.request(`/api/citations/${id}`, "GET", undefined, 404);
          console.log(JSON.stringify({ replaced: source.replaces, with: source.filename, oldVersion: replaced.version,
            priorConversationsInaccessible: new Set(conversations.values()).size, priorCitationsInaccessible: citationIds.size }));
          conversations.clear();
          citationIds.clear();
        }
        const document = await app.waitForReady(documentId, 300);
        assert.equal(document.pageCount, source.pages, "Ingested page count differs from source pin");
        assert.equal(document.version, version, "Indexed document has the wrong version");
        const original = await app.request(`/api/documents/${documentId}/file?version=${version}`);
        const storedHash = createHash("sha256").update(Buffer.from(await original.arrayBuffer())).digest("hex");
        assert.equal(storedHash, source.sha256, "Served original PDF differs from source pin");
        console.log(JSON.stringify({ file: source.filename, version, pages: document.pageCount, warnings: document.warnings,
          readyAndOriginalCheckMs: Math.round(performance.now() - start) }));
      } catch (error) {
        for (const test of source.cases) {
          console.log(JSON.stringify({
            ...caseMetadata(test, source), result: "error", expectedVersion: version, citations: [], reason: errorText(error),
          }));
        }
        continue;
      }
      for (const test of source.cases) {
        if (await runCase(app, test, source, documentId, version, conversations, citationIds, paceChat)) passed += 1;
      }
    }
  } finally {
    try {
      if (signedIn) {
        const { documents } = librarySchema.parse(await app.json("/api/library"));
        for (const { id } of documents) {
          try {
            await app.request(`/api/documents/${id}`, "DELETE");
            await app.request(`/api/documents/${id}/file`, "GET", undefined, 404);
          } catch (error) {
            cleanupErrors += 1;
            console.error(`Document cleanup failed: ${errorText(error)}`);
          }
        }
        const library = librarySchema.parse(await app.json("/api/library"));
        const threads = conversationListSchema.parse(await app.json("/api/conversations"));
        assert.ok(!library.documents.length && !threads.conversations.length, "Reviewer library or chat history was not cleared");
        for (const id of new Set(conversations.values())) {
          await app.request(`/api/conversations/${id}`, "GET", undefined, 404);
        }
        for (const id of citationIds) await app.request(`/api/citations/${id}`, "GET", undefined, 404);
        console.log(JSON.stringify({ cleanup: "verified", removedFiles: documents.length,
          removedConversationsChecked: new Set(conversations.values()).size, removedCitationsChecked: citationIds.size }));
      }
    } catch (error) {
      cleanupErrors += 1;
      console.error(`Library cleanup failed: ${errorText(error)}`);
    } finally {
      await app.signOut().catch((error: unknown) => {
        cleanupErrors += 1;
        console.error(`Sign-out failed: ${errorText(error)}`);
      });
    }
  }
  const total = files.reduce((sum, { source }) => sum + source.cases.length, 0);
  console.log(JSON.stringify({ passed, total, cleanupErrors }));
  if (passed !== total || cleanupErrors) process.exitCode = 1;
}

await main().catch((error: unknown) => {
  console.error(errorText(error));
  process.exitCode = 1;
});
