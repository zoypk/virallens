import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { after, afterEach, before, test } from 'node:test';
import type { z } from 'zod';
import {
  acceptedSchema, answerSchema, citationResponseSchema, conversationDetailSchema, conversationListSchema,
  conversationResponseSchema, deletionSchema, documentResponseSchema, errorSchema, jobResponseSchema,
  librarySchema, pageResponseSchema,
} from '../shared/api.js';
import { AiError, type AiProvider } from '../server/rag/ai.js';
import { runIngestionJob } from '../server/rag/jobs.js';
import { launchApp } from './support/app.js';
import { deleteTestAccounts } from './support/database.js';
import { budgetQuestion, codeQuestion, deterministicAi, syntheticPdf } from './support/synthetic.js';

const password = 'Acceptance-only password 72849!';
const accounts: string[] = [];
let app: Awaited<ReturnType<typeof launchApp>>;
let ownerAccount: Awaited<ReturnType<typeof signup>>;
let otherAccount: Awaited<ReturnType<typeof signup>>;
let generate = deterministicAi.generate;
const ai: AiProvider = { ...deterministicAi, generate: (input) => generate(input) };

before(async () => {
  app = await launchApp(ai);
  ownerAccount = await signup();
  otherAccount = await signup();
});
afterEach(async () => {
  generate = deterministicAi.generate;
  if (app && accounts.length) await app.db.query(`DELETE FROM user_libraries WHERE user_id IN (
    SELECT id FROM "user" WHERE email = ANY($1::text[]))`, [accounts]);
});
after(async () => {
  if (app) {
    try { await deleteTestAccounts(app.db, accounts); }
    finally { await app.close(); }
  }
});

class Client {
  private cookie = '';

  async request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has('origin')) headers.set('origin', app.origin);
    if (this.cookie) headers.set('cookie', this.cookie);
    const response = await fetch(`${app.origin}${path}`, { signal: AbortSignal.timeout(25_000), ...init, headers });
    const session = response.headers.getSetCookie().find((cookie) => cookie.includes('session_token='));
    if (session) this.cookie = session.split(';')[0];
    return response;
  }

  post(path: string, payload: object) {
    return this.request(path, {
      method: 'POST', body: JSON.stringify(payload), headers: { 'content-type': 'application/json' },
    });
  }

  sendPdf(bytes: Uint8Array, name = 'field-log.pdf', path = '/api/documents') {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), name);
    return this.request(path, { method: 'POST', body: form });
  }
}

async function json<S extends z.ZodType>(response: Response, schema: S, status?: number): Promise<z.infer<S>> {
  const body: unknown = await response.json();
  assert.ok(response.ok && (status === undefined || response.status === status),
    `Expected ${status ?? 'success'}, got ${response.status} ${JSON.stringify(body)}`);
  return schema.parse(body);
}

async function errorCode(response: Response, status: number, code?: string) {
  const body = errorSchema.parse(await response.json());
  assert.equal(response.status, status, JSON.stringify(body));
  if (code) assert.equal(body.error.code, code);
  return body.error;
}

async function signup() {
  const client = new Client();
  const credentials = { email: `${randomUUID()}@acceptance.example`, password };
  accounts.push(credentials.email);
  const response = await client.post('/api/auth/sign-up/email', { ...credentials, name: 'Acceptance Tester' });
  assert.equal(response.status, 200, await response.text());
  return { client, credentials };
}

function processJob(workerAi = ai, maxOcrPages = 0) {
  return runIngestionJob({ db: app.db, ai: workerAi, maxPages: app.config.limits.maxPdfPages,
    maxChunks: app.config.maxChunks, maxOcrPages });
}

function barrier() {
  const signal = new EventTarget();
  return { promise: once(signal, 'release'), resolve: () => signal.dispatchEvent(new Event('release')) };
}

async function assertNoOwnedContent(email: string) {
  for (const table of ['documents', 'document_versions', 'document_blobs', 'document_pages', 'chunks',
    'ingestion_jobs', 'conversations', 'messages', 'message_sources']) {
    const result = await app.db.query(`SELECT 1 FROM ${table} WHERE owner_id = (SELECT id FROM "user" WHERE email = $1)`, [email]);
    assert.equal(result.rowCount, 0, table);
  }
}

async function conversation(client: Client, scope: 'all' | string[] = 'all') {
  return (await json(await client.post('/api/conversations', { scope }), conversationResponseSchema, 201)).conversation.id;
}

function ask(client: Client, id: string, question = codeQuestion, clientRequestId = randomUUID()) {
  return client.post(`/api/conversations/${id}/messages`, { question, clientRequestId });
}

test('a short follow-up can retrieve evidence via the previous question in its own conversation', { timeout: 45_000 }, async () => {
  const { client } = ownerAccount;
  const bytes = await readFile('fixtures/pdfs/long-manual.pdf');
  const upload = await json(await client.sendPdf(bytes, 'long-manual.pdf'), acceptedSchema, 202);
  const quote = 'The scheduled maintenance interval is 75 days.';
  const followUp = 'And how often?';
  // Put the relevant page outside the vector shortlist so this exercises lexical recall.
  assert.equal(await processJob({ ...ai, async embed(texts) {
    const vectors = await ai.embed(texts);
    return vectors.map((vector, index) => texts[index].includes(quote) ? [0, 1, ...vector.slice(2)] : vector);
  } }), true);
  generate = async ({ question, evidence }) => {
    const source = evidence.find(({ text }) => text.includes(quote));
    if (question === followUp && source) {
      return { status: 'answered', reason: null, claims: [{ text: quote, evidence: [{ sourceId: source.sourceId, quote }] }] };
    }
    return { status: 'abstained', reason: 'insufficient_evidence', claims: [] };
  };
  const scope = [upload.document.id];
  const chat = await conversation(client, scope);
  await json(await ask(client, chat, 'What is the scheduled maintenance interval?'), answerSchema);
  const standalone = await conversation(client, scope);
  assert.equal((await json(await ask(client, standalone, followUp), answerSchema)).status, 'abstained');
  const answer = await json(await ask(client, chat, followUp), answerSchema);
  assert.equal(answer.status, 'answered');
  assert.deepEqual(answer.citations.map(({ page, excerpt }) => ({ page, excerpt })), [{ page: 37, excerpt: quote }]);
});

test('A01/A21 auth lifecycle, valid session access and origin enforcement', { timeout: 30_000 }, async () => {
  const anonymous = new Client();
  await errorCode(await anonymous.request('/api/library'), 401, 'AUTH_REQUIRED');
  const { client, credentials } = await signup();
  const library = await client.request('/api/library');
  assert.match(library.headers.get('cache-control') ?? '', /no-store/);
  assert.deepEqual((await json(library, librarySchema)).documents, []);
  const incorrectPassword = await anonymous.post('/api/auth/sign-in/email', { ...credentials, password: 'wrong password' });
  assert.equal(incorrectPassword.status, 401);
  await errorCode(await anonymous.request('/api/library'), 401);
  const login = await anonymous.post('/api/auth/sign-in/email', credentials);
  assert.ok(login.ok, await login.text());
  await json(await anonymous.request('/api/library'), librarySchema);

  const otherOrigin = await client.request('/api/conversations', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://example.test' },
    body: JSON.stringify({ scope: 'all' }),
  });
  await errorCode(otherOrigin, 403, 'INVALID_ORIGIN');
  await errorCode(await client.post('/api/conversations', { scope: 'unknown' }), 400, 'INVALID_REQUEST');
  const logout = await anonymous.post('/api/auth/sign-out', {});
  assert.ok(logout.ok, await logout.text());
  await errorCode(await anonymous.request('/api/library'), 401);
});

test('A02/A04/A06/A19 real upload, grounding, idempotency and two isolated accounts', { timeout: 45_000 }, async () => {
  const { client: owner } = ownerAccount;
  const { client: other } = otherAccount;
  const pdf = syntheticPdf();
  const upload = await json(await owner.sendPdf(pdf.bytes), acceptedSchema, 202);
  const url = `/api/documents/${upload.document.id}`;
  let result = await json(await owner.request(`/api/jobs/${upload.jobId}`), jobResponseSchema);
  assert.equal(result.job.phase, 'queued');
  assert.equal(await processJob(), true);
  result = await json(await owner.request(`/api/jobs/${upload.jobId}`), jobResponseSchema);
  assert.equal(result.job.phase, 'done', JSON.stringify(result.job));
  assert.equal(result.job.pagesDone, 2);
  const file = await owner.request(`${url}/file?version=1`);
  assert.equal(file.status, 200);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), pdf.bytes);
  const { page } = await json(await owner.request(`${url}/pages/${pdf.codePage}`), pageResponseSchema);
  assert.ok(page.text.includes(pdf.codeAnswer));

  const chat = await conversation(owner, [upload.document.id]);
  const requestId = randomUUID();
  const answer = await json(await ask(owner, chat, codeQuestion, requestId), answerSchema);
  assert.equal(answer.status, 'answered');
  assert.equal(answer.claims[0]?.text, pdf.codeAnswer);
  assert.equal(answer.citations.length, 1);
  const [source] = answer.citations;
  assert.ok(source);
  assert.equal(source.page, pdf.codePage);
  assert.equal(source.excerpt, pdf.codeAnswer);
  assert.deepEqual(answer.claims[0]?.citationIds, [source.id]);
  assert.deepEqual((await json(await owner.request(`/api/citations/${source.id}`), citationResponseSchema)).citation, source);
  assert.deepEqual(await json(await ask(owner, chat, codeQuestion, requestId), answerSchema), answer);
  const messages = await json(await owner.request(`/api/conversations/${chat}`), conversationDetailSchema);
  assert.equal(messages.messages.length, 2);
  const abstention = await json(await ask(owner, chat, 'When did the program change ownership?'), answerSchema);
  assert.equal(abstention.status, 'abstained');
  assert.deepEqual(abstention.citations, []);
  assert.deepEqual(abstention.claims, []);

  assert.deepEqual((await json(await other.request('/api/library'), librarySchema)).documents, []);
  assert.deepEqual((await json(await other.request('/api/conversations'), conversationListSchema)).conversations, []);
  for (const path of [url, `${url}/file?version=1`, `${url}/pages/${pdf.codePage}`,
    `/api/jobs/${upload.jobId}`, `/api/citations/${source.id}`, `/api/conversations/${chat}`]) {
    await errorCode(await other.request(path), 404, 'NOT_FOUND');
  }
  await errorCode(await other.sendPdf(pdf.bytes, 'replacement.pdf', `${url}/replace`), 404, 'NOT_FOUND');
  await errorCode(await other.request(`${url}/retry`, { method: 'POST' }), 404, 'NOT_FOUND');
  await errorCode(await other.request(url, { method: 'DELETE' }), 404, 'NOT_FOUND');
  await errorCode(await other.post('/api/conversations', { scope: [upload.document.id] }), 404, 'NOT_FOUND');
  await errorCode(await ask(other, chat), 404, 'NOT_FOUND');
  await errorCode(await other.request(`/api/conversations/${chat}`, { method: 'DELETE' }), 404, 'NOT_FOUND');
  const both = await json(await owner.request('/api/library'), librarySchema);
  assert.deepEqual(both.documents.map(({ id }) => id), [upload.document.id]);

  const separatePdf = syntheticPdf(pdf.code);
  const separate = await json(await other.sendPdf(separatePdf.bytes, 'other-log.pdf'), acceptedSchema, 202);
  assert.equal(await processJob(), true);
  const separateChat = await conversation(other);
  const ownerOnly = await json(await ask(other, separateChat), answerSchema);
  assert.equal(ownerOnly.status, 'answered');
  assert.deepEqual(ownerOnly.claims.map(({ text }) => text), [separatePdf.codeAnswer]);
  assert.deepEqual(ownerOnly.citations.map(({ documentId }) => documentId), [separate.document.id]);

  await json(await owner.sendPdf(separatePdf.bytes, 'unselected-log.pdf'), acceptedSchema, 202);
  assert.equal(await processJob(), true);
  const scopeOnly = await json(await ask(owner, chat), answerSchema);
  assert.equal(scopeOnly.status, 'answered');
  assert.deepEqual(scopeOnly.claims.map(({ text }) => text), [pdf.codeAnswer]);
  assert.deepEqual(scopeOnly.citations.map(({ documentId }) => documentId), [upload.document.id]);
});

test('PDF parser reports unavailable text, encryption and malformed input without publishing', { timeout: 45_000 }, async () => {
  const { client } = ownerAccount;
  for (const [name, code, unreadPage] of [
    ['malformed.pdf', 'INVALID_PDF'], ['encrypted.pdf', 'ENCRYPTED_PDF'],
    ['scanned-only.pdf', 'NEEDS_OCR', 1], ['mixed-text-image.pdf', 'NEEDS_OCR', 2],
  ] as const) {
    const upload = await client.sendPdf(await readFile(`fixtures/pdfs/${name}`), name);
    if (name === 'malformed.pdf' && upload.status === 400) {
      await errorCode(upload, 400, code);
      continue;
    }
    const { document, jobId } = await json(upload, acceptedSchema, 202);
    assert.equal(await processJob(), true);
    const { job } = await json(await client.request(`/api/jobs/${jobId}`), jobResponseSchema);
    assert.equal(job.phase, 'failed', name);
    assert.equal(job.errorCode, code, name);
    assert.equal(job.retryable, false, name);
    const url = `/api/documents/${document.id}`;
    const failed = (await json(await client.request(url), documentResponseSchema)).document;
    assert.equal(failed.status, 'failed');
    assert.deepEqual(failed.warnings, unreadPage ? [`PDF page ${unreadPage} needs OCR.`] : []);
    await json(await client.request(url, { method: 'DELETE' }), deletionSchema);
  }
  assert.equal((await client.request('/health/ready')).status, 200);
});

test('real OCR provenance survives citation replay and remains owner- and version-scoped', {
  timeout: 45_000, skip: process.env.TEST_OCR !== '1',
}, async () => {
  const { client, credentials } = await signup();
  const other = otherAccount.client;
  const expected = 'The visitor meal allowance is INR 444.';
  const upload = await json(await client.sendPdf(await readFile('fixtures/pdfs/mixed-text-image.pdf'),
    'mixed-text-image.pdf'), acceptedSchema, 202);
  assert.equal(await processJob(ai, 1), true);
  const url = `/api/documents/${upload.document.id}`;
  for (const physicalPage of [1, 2]) {
    const { page } = await json(await client.request(`${url}/pages/${physicalPage}`), pageResponseSchema);
    assert.equal(page.ocr, physicalPage === 2);
    assert.equal(page.text.includes(expected), physicalPage === 2);
    await errorCode(await other.request(`${url}/pages/${physicalPage}`), 404, 'NOT_FOUND');
  }
  generate = async ({ evidence }) => {
    const source = evidence.find(({ text }) => text.includes(expected));
    assert.ok(source, 'OCR evidence was retrieved from the current document');
    return { status: 'answered', reason: null,
      claims: [{ text: expected, evidence: [{ sourceId: source.sourceId, quote: expected }] }] };
  };
  const chat = await conversation(client, [upload.document.id]);
  const question = 'What is the visitor meal allowance?';
  const requestId = randomUUID();
  const answer = await json(await ask(client, chat, question, requestId), answerSchema);
  assert.equal(answer.status, 'answered');
  assert.equal(answer.citations.length, 1);
  const [source] = answer.citations;
  assert.equal(source.ocr, true);
  assert.equal(source.page, 2);
  assert.equal(source.excerpt, expected);
  assert.equal(source.version, 1);
  assert.deepEqual(await json(await ask(client, chat, question, requestId), answerSchema), answer);
  const sourceUrl = `/api/citations/${source.id}`;
  assert.deepEqual((await json(await client.request(sourceUrl), citationResponseSchema)).citation, source);
  await errorCode(await other.request(sourceUrl), 404, 'NOT_FOUND');
  await json(await client.sendPdf(syntheticPdf().bytes, 'mixed-text-image.pdf', `${url}/replace`), acceptedSchema, 202);
  await errorCode(await client.request(sourceUrl), 404, 'NOT_FOUND');
  await errorCode(await client.request(`${url}/pages/2?version=1`), 404, 'NOT_FOUND');
  await json(await client.request(url, { method: 'DELETE' }), deletionSchema);
  await assertNoOwnedContent(credentials.email);
});

test('A08/A09/A11 replacement invalidates old URLs and discards an in-flight answer even if the update fails', { timeout: 45_000 }, async () => {
  const { client, credentials } = ownerAccount;
  const pdf = syntheticPdf();
  const { document } = await json(await client.sendPdf(pdf.bytes), acceptedSchema, 202);
  assert.equal(await processJob(), true);
  const url = `/api/documents/${document.id}`;
  const storedChat = await conversation(client);
  const answer = await json(await ask(client, storedChat), answerSchema);
  const oldCitation = answer.citations[0]?.id;
  assert.ok(oldCitation);

  const chat = await conversation(client);
  const entered = barrier();
  const release = barrier();
  generate = async (input) => {
    entered.resolve();
    await release.promise;
    return deterministicAi.generate(input);
  };
  const pending = ask(client, chat);
  try {
    await Promise.race([entered.promise, pending.then((early) => assert.fail(`Generation completed before barrier: HTTP ${early.status}`))]);
    const invalid = await readFile('fixtures/pdfs/scanned-only.pdf');
    const replacement = await json(await client.sendPdf(invalid, 'update.pdf', `${url}/replace`), acceptedSchema, 202);
    assert.equal(replacement.document.version, 2);
    assert.equal(replacement.document.status, 'updating');
    await errorCode(await client.request(`${url}/file?version=1`), 404, 'NOT_FOUND');
    await errorCode(await client.request(`/api/citations/${oldCitation}`), 404, 'NOT_FOUND');
    assert.deepEqual((await json(await client.request('/api/conversations'), conversationListSchema)).conversations, []);
    assert.equal(await processJob(), true);
    const { job } = await json(await client.request(`/api/jobs/${replacement.jobId}`), jobResponseSchema);
    assert.equal(job.phase, 'failed');
    assert.equal(job.errorCode, 'NEEDS_OCR');
    await errorCode(await client.request(`${url}/file?version=1`), 404, 'NOT_FOUND');
  } finally {
    release.resolve();
  }
  await errorCode(await pending, 409, 'DOCUMENT_SET_CHANGED');
  await errorCode(await client.request(`/api/conversations/${chat}`), 404, 'NOT_FOUND');
  await json(await client.request(url, { method: 'DELETE' }), deletionSchema);
  await errorCode(await client.request(`${url}/file`), 404, 'NOT_FOUND');
  const { documents, usage } = await json(await client.request('/api/library'), librarySchema);
  assert.deepEqual(documents, []);
  assert.deepEqual(usage, { documents: 0, bytes: 0 });
  await assertNoOwnedContent(credentials.email);
});

test('A10/A14 deletion during ingestion cannot publish; a generation outage is operational', { timeout: 45_000 }, async () => {
  const { client, credentials } = ownerAccount;
  const pdf = syntheticPdf();
  const { document, jobId } = await json(await client.sendPdf(pdf.bytes), acceptedSchema, 202);
  const url = `/api/documents/${document.id}`;
  const entered = barrier();
  const release = barrier();
  const work = processJob({ ...ai, async embed(texts) {
    entered.resolve();
    await release.promise;
    return ai.embed(texts);
  } });
  try {
    await Promise.race([entered.promise, work.then(() => assert.fail('Job ended before the embedding barrier'))]);
    await json(await client.request(url, { method: 'DELETE' }), deletionSchema);
  } finally {
    release.resolve();
  }
  await work;
  await errorCode(await client.request(url), 404, 'NOT_FOUND');
  await errorCode(await client.request(`${url}/file`), 404, 'NOT_FOUND');
  await errorCode(await client.request(`/api/jobs/${jobId}`), 404, 'NOT_FOUND');
  assert.equal(await processJob(), false);
  await assertNoOwnedContent(credentials.email);

  const second = await json(await client.sendPdf(pdf.bytes), acceptedSchema, 202);
  assert.equal(await processJob(), true);
  const chat = await conversation(client);
  generate = async () => { throw new AiError('AI_UNAVAILABLE'); };
  assert.equal((await errorCode(await ask(client, chat), 503, 'AI_UNAVAILABLE')).retryable, true);
  const detail = await json(await client.request(`/api/conversations/${chat}`), conversationDetailSchema);
  assert.ok(detail.messages.every((message) => message.role !== 'assistant'));
  generate = deterministicAi.generate;
  const recovered = await json(await ask(client, chat, budgetQuestion), answerSchema);
  assert.equal(recovered.claims[0]?.text, pdf.allowanceAnswer);
  const currentCitation = recovered.citations[0]?.id;
  assert.ok(currentCitation);
  await json(await client.request(`/api/documents/${second.document.id}`, { method: 'DELETE' }), deletionSchema);
  await errorCode(await client.request(`/api/citations/${currentCitation}`), 404, 'NOT_FOUND');
  await assertNoOwnedContent(credentials.email);
});

test('A03/A13 accepted bytes survive restart and expired work resumes without duplicate chunks', { timeout: 75_000 }, async () => {
  const { client } = ownerAccount;
  const bytes = await readFile('fixtures/pdfs/long-manual.pdf');
  const upload = await json(await client.sendPdf(bytes, 'long-manual.pdf'), acceptedSchema, 202);
  await app.close();
  app = await launchApp(ai);
  const jobPath = `/api/jobs/${upload.jobId}`;
  assert.equal((await json(await client.request(jobPath), jobResponseSchema)).job.phase, 'queued');
  const persisted = await app.db.query<{ bytes: Buffer }>(`SELECT b.bytes FROM document_blobs b
    JOIN ingestion_jobs j ON b.version_id = j.version_id WHERE j.id = $1`, [upload.jobId]);
  assert.deepEqual(persisted.rows[0]?.bytes, bytes);

  let batches = 0;
  const partialWorker: AiProvider = { ...ai, async embed(texts) {
    batches += 1;
    if (batches >= 2) throw new AiError('AI_UNAVAILABLE');
    return ai.embed(texts);
  } };
  assert.equal(await processJob(partialWorker), true);
  const waiting = (await json(await client.request(jobPath), jobResponseSchema)).job;
  assert.equal(waiting.phase, 'retry_wait');
  assert.ok(waiting.chunksDone > 0);
  assert.ok((waiting.totalChunks ?? 0) > waiting.chunksDone);
  const documentPath = `/api/documents/${upload.document.id}`;
  assert.equal((await json(await client.request(documentPath), documentResponseSchema)).document.status, 'processing');
  assert.equal(await processJob(), false);

  await app.db.query(`UPDATE ingestion_jobs
    SET phase = 'embedding', lease_token = $2, lease_until = now() - interval '1 hour', next_attempt_at = now() - interval '1 hour'
    WHERE id = $1`, [upload.jobId, randomUUID()]);
  assert.equal(await processJob(), true);
  assert.equal(await processJob(), false);
  const ready = (await json(await client.request(jobPath), jobResponseSchema)).job;
  assert.equal(ready.phase, 'done');
  assert.equal(ready.chunksDone, ready.totalChunks);
  assert.equal((await json(await client.request(documentPath), documentResponseSchema)).document.pageCount, 48);
  const chunkResult = await app.db.query('SELECT 1 FROM chunks WHERE document_id = $1', [upload.document.id]);
  assert.equal(chunkResult.rowCount, ready.totalChunks);
  const file = await client.request(`${documentPath}/file?version=1`);
  assert.equal(file.status, 200);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
});

test('A22 upload and storage limits preserve an existing ready file and its revision', { timeout: 30_000 }, async () => {
  const pdf = syntheticPdf();
  const exact = pdf.bytes.length;
  await app.close();
  app = await launchApp(ai, 0, {
    MAX_UPLOAD_BYTES: String(exact), MAX_BYTES_PER_USER: String(exact), MAX_DOCUMENTS_PER_USER: '1',
  });
  const { client } = ownerAccount;
  const { document } = await json(await client.sendPdf(pdf.bytes), acceptedSchema, 202);
  assert.equal(await processJob(), true);
  const url = `/api/documents/${document.id}`;
  const before = await json(await client.request('/api/library'), librarySchema);
  await errorCode(await client.sendPdf(pdf.bytes), 413, 'DOCUMENT_LIMIT_EXCEEDED');
  await errorCode(await client.sendPdf(Buffer.concat([pdf.bytes, Buffer.of(0x20)]), 'oversized.pdf', `${url}/replace`),
    413, 'FILE_TOO_LARGE');
  const after = await json(await client.request('/api/library'), librarySchema);
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.documents, before.documents);
  assert.deepEqual(after.usage, { documents: 1, bytes: exact });
  const file = await client.request(`${url}/file?version=1`);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), pdf.bytes);
});
