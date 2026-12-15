import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { conversationListSchema, librarySchema, publicConfigSchema, type Answer } from "../shared/api.js";
import { sources, type ExternalCase, type ExternalSource } from "./external-eval-cases.js";
import { liveApp } from "./live-app.js";

const maxSourceBytes = 1_000_000;
const maxSourcePages = 10;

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

function grade(answer: Answer, expected: ExternalCase["expected"], documentId: string) {
  if (answer.status !== expected.status) return `Expected ${expected.status}`;
  if (expected.status === "abstained") {
    return answer.claims.length || answer.citations.length ? "Abstention included claims or citations" : undefined;
  }
  if (answer.citations.some((citation) => citation.documentId !== documentId || citation.version !== 1)) {
    return "Cited the wrong document or version";
  }
  if (answer.claims.some(({ citationIds }) => !citationIds.length ||
    citationIds.some((id) => !answer.citations.some((citation) => citation.id === id)))) {
    return "A claim has missing or unresolved citations";
  }
  const matchingClaims = answer.claims.filter(({ text }) => expected.claim.test(text));
  if (!matchingClaims.length) return `Expected the fact and unit: ${expected.fact}`;
  if (!matchingClaims.some(({ citationIds }) => answer.citations.some((citation) =>
    citationIds.includes(citation.id) && citation.page === expected.page &&
    expected.excerpt.test(normalize(citation.excerpt))))) {
    return `Matching claim needs supporting text from physical page ${expected.page}`;
  }
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Unexpected error";
}

async function runCase(app: ReturnType<typeof liveApp>, test: ExternalCase, documentId: string) {
  let answer: Answer | undefined;
  let elapsedMs: number | undefined;
  let reason: string | undefined;
  let errored = false;
  try {
    const conversationId = await app.conversation(documentId);
    const start = performance.now();
    answer = await app.ask(conversationId, test.question);
    elapsedMs = Math.round(performance.now() - start);
    await app.verifyCitations(answer);
    reason = grade(answer, test.expected, documentId);
  } catch (error) {
    errored = true;
    reason = errorText(error);
  }
  console.log(JSON.stringify({
    case: test.id, result: errored ? "error" : reason ? "fail" : "pass", expectedStatus: test.expected.status,
    expectedPage: test.expected.status === "answered" ? test.expected.page : undefined,
    status: answer?.status, citedPages: answer?.citations.map(({ page }) => page) ?? [], elapsedMs,
    claims: answer?.claims.map(({ text }) => text), reason,
  }));
  return !errored && !reason;
}

async function main() {
  const sourcesOnly = process.argv.length === 3 && process.argv[2] === "--check-sources";
  assert.ok(sourcesOnly || process.argv.length === 2, "Usage: npm run test:external [-- --check-sources]");
  assert.ok(sourcesOnly || process.env.RUN_EXTERNAL_EVAL === "1", "Set RUN_EXTERNAL_EVAL=1 to opt in to real provider calls");
  const origin = process.env.LIVE_APP_ORIGIN;
  assert.ok(sourcesOnly || origin, "Set LIVE_APP_ORIGIN to a running ViralLens instance");
  const files = await Promise.all(sources.map(download));
  for (const { source } of files) {
    console.log(JSON.stringify({ source: source.url, sha256: source.sha256, bytes: source.bytes, pinnedPages: source.pages }));
  }
  if (sourcesOnly) {
    const { extractPdf } = await import("../server/rag/pdf.js");
    for (const { source, bytes } of files) {
      const { pages, warnings } = await extractPdf(bytes, maxSourcePages);
      assert.equal(pages.length, source.pages, "Extracted page count differs from source pin");
      console.log(JSON.stringify({ file: source.filename, pages: pages.length, warnings }));
      for (const { id, expected } of source.cases) {
        if (expected.status === "abstained") continue;
        const page = pages.find(({ page }) => page === expected.page);
        assert.ok(page && (expected.pageAnchor ?? expected.excerpt).test(normalize(page.text)),
          `${id} expected source anchor missing from physical page ${expected.page}`);
        console.log(JSON.stringify({ case: id, physicalPage: expected.page, matched: expected.fact }));
      }
    }
    return;
  }

  assert.ok(origin);
  const app = liveApp(new URL(origin).origin);
  const { aiConfigured, limits } = publicConfigSchema.parse(await app.json("/api/limits"));
  assert.equal(aiConfigured, true, "The running application needs real Workers AI credentials");
  assert.ok(files.length <= limits.maxDocumentsPerUser &&
    files.reduce((sum, { source }) => sum + source.bytes, 0) <= limits.maxBytesPerUser,
  "Corpus exceeds application account limits");
  for (const { source } of files) {
    assert.ok(source.bytes <= limits.maxUploadBytes && source.pages <= limits.maxPdfPages,
      `${source.filename} exceeds application file limits`);
  }

  let passed = 0;
  let signedIn = false;
  let cleanupErrors = 0;
  try {
    await app.signUp("external-eval", "External PDF evaluation");
    signedIn = true;
    for (const { source, bytes } of files) {
      let documentId: string;
      try {
        documentId = await app.upload(source.filename, bytes);
        const document = await app.waitForReady(documentId);
        assert.equal(document.pageCount, source.pages, "Ingested page count differs from source pin");
        console.log(JSON.stringify({ file: source.filename, pages: document.pageCount, warnings: document.warnings }));
      } catch (error) {
        for (const test of source.cases) {
          console.log(JSON.stringify({
            case: test.id, result: "error", expectedStatus: test.expected.status, citedPages: [], reason: errorText(error),
          }));
        }
        continue;
      }
      for (const test of source.cases) {
        if (await runCase(app, test, documentId)) passed += 1;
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
