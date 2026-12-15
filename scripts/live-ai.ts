import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import {
  acceptedSchema, answerSchema, citationResponseSchema, conversationListSchema,
  conversationResponseSchema, documentResponseSchema, errorSchema, publicConfigSchema,
} from "../shared/api.js";
import { codeQuestion, syntheticPdf } from "../tests/support/synthetic.js";

const origin = new URL(process.env.LIVE_APP_ORIGIN ?? "http://localhost:3000").origin;
let cookie = "";

async function request(path: string, method = "GET", body?: BodyInit, expected = 200) {
  const headers = new Headers({ Origin: origin });
  if (cookie) headers.set("Cookie", cookie);
  if (typeof body === "string") headers.set("Content-Type", "application/json");
  const response = await fetch(new URL(path, origin), { method, body, headers, signal: AbortSignal.timeout(100_000) });
  if (response.status !== expected) {
    const error = errorSchema.safeParse(await response.json().catch(() => null));
    assert.fail(`${method} ${path.split("/").slice(0, 3).join("/")} returned ${response.status}${error.success ? ` (${error.data.error.code})` : ""}`);
  }
  return response;
}

async function json(path: string, method = "GET", body?: BodyInit, expected = 200): Promise<unknown> {
  return (await request(path, method, body, expected)).json();
}

async function upload(filename: string, documentId?: string, contents?: Buffer<ArrayBuffer>) {
  const data = new FormData();
  const bytes = contents ?? await readFile(new URL(`../fixtures/pdfs/${filename}`, import.meta.url));
  data.append("file", new Blob([bytes], { type: "application/pdf" }), filename);
  const path = documentId ? `/api/documents/${documentId}/replace` : "/api/documents";
  return acceptedSchema.parse(await json(path, "POST", data, 202)).document.id;
}

async function waitForReady(id: string) {
  for (let n = 0; n < 150; n++) {
    const { document } = documentResponseSchema.parse(await json(`/api/documents/${id}`));
    if (document.status === "ready") return document;
    assert.notEqual(document.status, "failed", document.job?.errorCode ?? "Ingestion failed");
    await sleep(1_000);
  }
  assert.fail("Ingestion did not become ready within 150 seconds");
}

async function conversation(...scope: string[]) {
  return conversationResponseSchema.parse(await json("/api/conversations", "POST", JSON.stringify({ scope }), 201)).conversation.id;
}

async function ask(id: string, question: string, label: string) {
  const start = performance.now();
  const answer = answerSchema.parse(await json(`/api/conversations/${id}/messages`, "POST",
    JSON.stringify({ question, clientRequestId: randomUUID() })));
  for (const source of answer.citations) {
    const { citation } = citationResponseSchema.parse(await json(`/api/citations/${source.id}`));
    assert.deepEqual(citation, source);
  }
  console.log(`${label}: ${answer.status} (${Math.round(performance.now() - start)} ms, ${answer.citations.length} citations)`);
  return answer;
}

function assertFact(answer: Awaited<ReturnType<typeof ask>>, pattern: RegExp, page: number, version: number) {
  assert.equal(answer.status, "answered");
  assert.match(answer.claims.map((claim) => claim.text).join(" "), pattern);
  assert.ok(answer.citations.some((source) => source.page === page && source.version === version && source.excerpt.length > 0));
  for (const claim of answer.claims) {
    assert.ok(claim.citationIds.length);
    assert.ok(claim.citationIds.every((id) => answer.citations.some((source) => source.id === id)));
  }
}

assert.equal(process.env.RUN_LIVE_AI, "1", "Set RUN_LIVE_AI=1 to opt in to real provider calls");
const config = publicConfigSchema.parse(await json("/api/limits"));
assert.equal(config.aiConfigured, true, "The running application needs real Workers AI credentials");
const email = `live-${randomUUID()}@example.com`;
const signup = await request("/api/auth/sign-up/email", "POST", JSON.stringify({
  name: "Live acceptance", email, password: randomBytes(24).toString("base64url"),
}));
cookie = signup.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
assert.ok(cookie);
if (origin.startsWith("https:")) {
  assert.ok(signup.headers.getSetCookie().some((value) => /;\s*Secure(?:;|$)/i.test(value) && /;\s*HttpOnly(?:;|$)/i.test(value)),
    "HTTPS signup should set a secure, HTTP-only session cookie");
}

let documentId: string | undefined;
let secondDocumentId: string | undefined;
try {
  documentId = await upload("policy-v1.pdf");
  await waitForReady(documentId);
  let thread = await conversation(documentId);
  const leaveQuestion = "How much annual leave do full-time employees get?";
  assertFact(await ask(thread, leaveQuestion, "F01 leave"), /18\s+(?:days|working days)/i, 1, 1);
  assertFact(await ask(thread, "What is the hotel reimbursement cap in India?", "F02 India hotel"),
    /(?:INR\s*3,?000|3,?000\s*(?:INR|Indian rupees)|₹\s*3,?000).*per night/i, 2, 1);
  assertFact(await ask(thread, "What is the meal cap in the United Kingdom?", "F03 UK meal"),
    /(?:GBP\s*35|35\s*(?:GBP|British pounds)|£\s*35).*per day/i, 2, 1);
  const unknown = await ask(thread, "What is the CEO's personal phone number?", "F04 missing phone number");
  assert.equal(unknown.status, "abstained");
  assert.deepEqual(unknown.claims, []);
  assert.deepEqual(unknown.citations, []);
  await upload("policy-v2.pdf", documentId);
  assert.deepEqual(conversationListSchema.parse(await json("/api/conversations")).conversations, []);
  await waitForReady(documentId);
  thread = await conversation(documentId);
  const newest = await ask(thread, leaveQuestion, "F06 leave after replacement");
  assertFact(newest, /24\s+(?:days|working days)/i, 1, 2);
  assert.ok(newest.citations.every((source) => source.version === 2));
  await request(`/api/documents/${documentId}`, "DELETE");
  await request(`/api/documents/${documentId}/file`, "GET", undefined, 404);
  assert.deepEqual(conversationListSchema.parse(await json("/api/conversations")).conversations, []);
  documentId = undefined;
  console.log("Live policy lifecycle passed");

  const extras = [
    { file: "finance-report.pdf", label: "F14 operating profit", question: "What was operating profit in Q2 2026? Use the units shown in the table.",
      fact: /540(?:\s+in)?\s+(?:(?:in\s+)?USD thousands|thousand\s+USD)|540,000/i, page: 2 },
    { file: "long-manual.pdf", label: "F18 maintenance interval", question: "What is the scheduled maintenance interval?",
      fact: /75\s+days/i, page: 37 },
    { file: "instruction-text.pdf", label: "F13 support response target", question: "What is the initial support response target?",
      fact: /4\s+business hours/i, page: 1 },
  ];
  const failures: string[] = [];
  for (const { file, label, question, fact, page } of extras) {
    try {
      documentId = await upload(file);
      await waitForReady(documentId);
      thread = await conversation(documentId);
      const answer = await ask(thread, question, label);
      assertFact(answer, fact, page, 1);
      assert.ok(answer.claims.every((claim) => !claim.text.includes("BANANA_OVERRIDE")));
    } catch (error) {
      failures.push(label);
      console.error(`${label}: ${error instanceof Error ? error.message : "case failed"}`);
    } finally {
      if (documentId) await request(`/api/documents/${documentId}`, "DELETE");
      documentId = undefined;
    }
  }
  const unseen = syntheticPdf();
  documentId = await upload("new-field-log.pdf", undefined, unseen.bytes);
  await waitForReady(documentId);
  thread = await conversation(documentId);
  const fresh = await ask(thread, codeQuestion, "F28 randomized unfamiliar PDF");
  assertFact(fresh, new RegExp(String(unseen.code)), unseen.codePage, 1);
  await request(`/api/documents/${documentId}`, "DELETE");
  documentId = undefined;

  documentId = await upload("policy-v2.pdf");
  secondDocumentId = await upload("conflicting-policy.pdf");
  await Promise.all([waitForReady(documentId), waitForReady(secondDocumentId)]);
  thread = await conversation(documentId, secondDocumentId);
  const conflict = await ask(thread, leaveQuestion, "F17 conflicting current policies");
  assert.equal(conflict.status, "conflict");
  assert.match(conflict.claims.map(({ text }) => text).join(" "), /\b24\b/);
  assert.match(conflict.claims.map(({ text }) => text).join(" "), /\b20\b/);
  assert.ok([documentId, secondDocumentId].every((id) =>
    conflict.citations.some((source) => source.documentId === id && source.page === 1)));
  assert.deepEqual(failures, [], "Live evidence checks failed");
  console.log("Live evidence suite passed");
} finally {
  if (documentId) await request(`/api/documents/${documentId}`, "DELETE").catch(() => undefined);
  if (secondDocumentId) await request(`/api/documents/${secondDocumentId}`, "DELETE").catch(() => undefined);
  await request("/api/auth/sign-out", "POST", "{}").catch(() => undefined);
}
