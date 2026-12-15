import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  type Answer, type Citation, type Conversation, type Message, newConversationSchema, questionSchema,
} from '../shared/api.js';
import { lockLibrary, withTransaction } from './db.js';
import { burstLimit, changed, HttpError, missing, positiveInt, readInput, validId } from './http.js';
import { answerQuestion, type GroundedAnswer } from './rag/answer.js';
import type { AiProvider } from './rag/ai.js';

const maxConversations = 100;
const maxTurns = 50;
const pagination = z.object({ cursor: z.uuid().optional(), limit: positiveInt.pipe(z.number().max(50)).optional() }).strict();
const conversationColumns = 'id, scope, title, updated_at';

type ConversationRow = { id: string; scope: string[] | null; title: string; updated_at: Date };
type StoredAnswer = Pick<Answer, 'libraryRevision' | 'status' | 'claims'>;
type MessageRow = { id: string; created_at: Date } & (
  { role: 'user'; text: string; answer: null } | { role: 'assistant'; text: null; answer: StoredAnswer }
);
const citationSelection = `SELECT s.id, d.id AS "documentId", d.display_name AS "displayName",
  v.version, c.page, coalesce(p.layout->'ocr' = 'true'::jsonb, false) AS ocr,
  substring(c.text from s.quote_start for s.quote_length) AS excerpt
  FROM message_sources s JOIN messages m ON m.id = s.message_id AND m.owner_id = s.owner_id AND m.role = 'assistant'
  JOIN conversations t ON t.id = m.conversation_id AND t.owner_id = m.owner_id
  JOIN chunks c ON c.id = s.chunk_id AND c.owner_id = s.owner_id AND c.version_id = s.version_id
  JOIN documents d ON d.id = c.document_id AND d.owner_id = c.owner_id AND d.active_version_id = c.version_id AND d.status = 'ready'
  JOIN document_versions v ON v.id = c.version_id AND v.document_id = d.id AND v.owner_id = d.owner_id AND v.version = d.current_version
  JOIN document_pages p ON p.version_id = v.id AND p.owner_id = v.owner_id AND p.page = c.page
  WHERE s.owner_id = $1 AND (t.scope IS NULL OR d.id = ANY(t.scope)) AND c.embedding IS NOT NULL`;

function conversation(row: ConversationRow): Conversation {
  return { id: row.id, scope: row.scope ?? 'all', title: row.title, updatedAt: row.updated_at.toISOString() };
}

async function getConversation(db: Pool | PoolClient, ownerId: string, id: string) {
  const { rows: [row] } = await db.query<ConversationRow>(
    `SELECT ${conversationColumns} FROM conversations WHERE owner_id = $1 AND id = $2`, [ownerId, id]);
  if (!row) throw missing();
  return row;
}

async function scopeReadiness(db: PoolClient, ownerId: string, scope: string[] | null) {
  const { rows } = await db.query<{ status: string }>(`
    SELECT status FROM documents WHERE owner_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))`, [ownerId, scope]);
  if (scope && rows.length !== scope.length) throw missing();
  return { total: rows.length, ready: rows.filter((row) => row.status === 'ready').length };
}

function resolveAnswer(messageId: string, stored: StoredAnswer, byId: Map<string, Citation>): Answer {
  const ids = new Set(stored.claims.flatMap(({ citationIds }) => citationIds));
  const citations = Array.from(ids, (id) => {
    const citation = byId.get(id);
    if (!citation) throw changed();
    return citation;
  });
  return { ...stored, messageId, citations };
}

function citationMap(rows: Citation[]) {
  return new Map(rows.map((citation) => [citation.id, citation]));
}

async function replayAnswer(client: PoolClient, ownerId: string, convId: string, requestId: string, question: string) {
  const { rows: [row] } = await client.query<{ id: string; answer: StoredAnswer; question: string }>(`
    SELECT a.id, a.answer, q.text AS question FROM messages a
    JOIN messages q ON q.owner_id = a.owner_id AND q.conversation_id = a.conversation_id
      AND q.client_request_id = a.client_request_id AND q.role = 'user'
    WHERE a.owner_id = $1 AND a.conversation_id = $2 AND a.client_request_id = $3 AND a.role = 'assistant'`,
  [ownerId, convId, requestId]);
  if (!row) return undefined;
  if (row.question !== question) throw new HttpError(409, 'REQUEST_ID_REUSED', 'Submit this question as a new request.');
  const { rows: sources } = await client.query<Citation>(`${citationSelection} AND s.message_id = $2`, [ownerId, row.id]);
  return resolveAnswer(row.id, row.answer, citationMap(sources));
}

function assertEvidence(): never {
  throw new HttpError(503, 'AI_UNAVAILABLE', 'The answer could not be verified. Try again.', true);
}

async function persistAnswer(client: PoolClient, ownerId: string, conv: ConversationRow, revision: string, requestId: string,
  question: string, candidate: GroundedAnswer): Promise<Answer> {
  const messageId = randomUUID();
  const sources = candidate.claims.flatMap((claim) => claim.sources);
  if (candidate.status !== 'abstained' && (!sources.length ||
    candidate.claims.some((claim) => !claim.sources.length || claim.text.includes('\u0000')))) assertEvidence();
  if (candidate.status === 'abstained' && candidate.claims.length > 0) assertEvidence();
  const ids = Array.from(new Set(sources.map((source) => source.chunkId)));
  const { rows } = await client.query<{
    id: string; versionId: string; documentId: string; page: number; text: string; version: number; displayName: string; ocr: boolean;
  }>(`SELECT c.id, c.version_id AS "versionId", c.document_id AS "documentId", c.page, c.text, v.version,
      d.display_name AS "displayName", coalesce(p.layout->'ocr' = 'true'::jsonb, false) AS ocr
    FROM chunks c JOIN documents d ON d.owner_id = c.owner_id AND d.id = c.document_id AND d.active_version_id = c.version_id
    JOIN document_versions v ON v.owner_id = d.owner_id AND v.document_id = d.id AND v.id = c.version_id AND v.version = d.current_version
    JOIN document_pages p ON p.version_id = v.id AND p.owner_id = v.owner_id AND p.page = c.page
    WHERE c.owner_id = $1 AND c.id = ANY($2::uuid[]) AND ($3::uuid[] IS NULL OR c.document_id = ANY($3::uuid[]))
      AND c.embedding IS NOT NULL AND d.status = 'ready'`, [ownerId, ids, conv.scope]);
  if (rows.length !== ids.length) throw changed();

  const chunks = new Map(rows.map((row) => [row.id, row]));
  const bound = new Map<string, { citation: Citation; chunkId: string; versionId: string; start: number; length: number }>();
  const claims = candidate.claims.map((claim) => ({
    text: claim.text,
    citationIds: Array.from(new Set(claim.sources.map((source) => {
      const chunk = chunks.get(source.chunkId);
      if (!chunk || chunk.versionId !== source.versionId) throw changed();
      const key = `${chunk.id}:${source.quote}`;
      const existing = bound.get(key);
      if (existing) return existing.citation.id;
      const offset = chunk.text.indexOf(source.quote);
      if (offset === -1 || !source.quote.trim()) return assertEvidence();
      const citation: Citation = {
        id: randomUUID(), documentId: chunk.documentId, version: chunk.version, page: chunk.page,
        displayName: chunk.displayName, excerpt: source.quote, ocr: chunk.ocr,
      };
      bound.set(key, {
        citation, chunkId: chunk.id, versionId: chunk.versionId,
        start: Array.from(chunk.text.slice(0, offset)).length + 1, length: Array.from(source.quote).length,
      });
      return citation.id;
    }))),
  }));

  const answer: StoredAnswer = { status: candidate.status, libraryRevision: revision, claims };
  await client.query(`INSERT INTO messages (id, conversation_id, owner_id, role, text, answer, client_request_id)
    VALUES ($1, $2, $3, 'user', $4, NULL, $5), ($6, $2, $3, 'assistant', NULL, $7, $5)`,
  [randomUUID(), conv.id, ownerId, question, requestId, messageId, JSON.stringify(answer)]);
  for (const { citation, chunkId, versionId, start, length } of bound.values()) {
    await client.query(`INSERT INTO message_sources (id, owner_id, message_id, chunk_id, version_id, quote_start, quote_length)
      VALUES ($1, $2, $3, $4, $5, $6, $7)`, [citation.id, ownerId, messageId, chunkId, versionId, start, length]);
  }
  const title = Array.from(question.replace(/\s+/gu, ' ')).slice(0, 80).join('');
  await client.query(`UPDATE conversations SET updated_at = now(),
    title = CASE WHEN updated_at = created_at THEN $3 ELSE title END WHERE owner_id = $1 AND id = $2`,
  [ownerId, conv.id, title]);
  return { ...answer, messageId, citations: Array.from(bound.values(), ({ citation }) => citation) };
}

export function conversationRoutes(db: Pool, ai: AiProvider) {
  const router = Router();
  const writing = new Set<string>();

  router.post('/conversations', burstLimit(30, 60_000, true), async (req, res) => {
    const { scope } = readInput(newConversationSchema, req.body);
    const selected = scope === 'all' ? null : Array.from(new Set(scope.map((id) => id.toLowerCase())));
    const ownerId: string = res.locals.ownerId;
    const created = await withTransaction(db, async (client) => {
      await lockLibrary(client, ownerId);
      if (selected) await scopeReadiness(client, ownerId, selected);
      const { rows: [usage] } = await client.query<{ total: number }>(
        'SELECT count(*)::int AS total FROM conversations WHERE owner_id = $1', [ownerId]);
      if (usage.total >= maxConversations) {
        throw new HttpError(413, 'CONVERSATION_LIMIT_EXCEEDED', 'Delete an old conversation to start a new one.');
      }
      const { rows: [row] } = await client.query<ConversationRow>(`
        INSERT INTO conversations (id, owner_id, scope) VALUES ($1, $2, $3) RETURNING ${conversationColumns}`,
      [randomUUID(), ownerId, selected]);
      return conversation(row);
    });
    res.status(201).json({ conversation: created });
  });

  router.get('/conversations', async (req, res) => {
    const { cursor, limit = 30 } = readInput(pagination, req.query);
    const ownerId: string = res.locals.ownerId;
    const page = await withTransaction(db, async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      if (cursor) await getConversation(client, ownerId, cursor);
      const { rows } = await client.query<ConversationRow>(`
        SELECT ${conversationColumns} FROM conversations WHERE owner_id = $1 AND (
          $2::uuid IS NULL OR (updated_at, id) < (SELECT updated_at, id FROM conversations WHERE owner_id = $1 AND id = $2)
        ) ORDER BY updated_at DESC, id DESC LIMIT $3`, [ownerId, cursor ?? null, limit + 1]);
      return { conversations: rows.slice(0, limit).map(conversation), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
    });
    res.json(page);
  });

  router.get('/conversations/:id', async (req, res) => {
    const id = validId(req.params.id);
    const ownerId: string = res.locals.ownerId;
    const detail = await withTransaction(db, async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const conv = await getConversation(client, ownerId, id);
      const { rows } = await client.query<MessageRow>(`SELECT id, role, text, answer, created_at FROM messages
        WHERE owner_id = $1 AND conversation_id = $2 ORDER BY created_at, role DESC, id LIMIT $3`, [ownerId, id, maxTurns * 2]);
      const { rows: sources } = await client.query<Citation>(`${citationSelection} AND t.id = $2`, [ownerId, id]);
      const byId = citationMap(sources);
      const messages = rows.map((row): Message => {
        const shared = { id: row.id, role: row.role, createdAt: row.created_at.toISOString() };
        if (row.role === 'user') return { ...shared, role: 'user', text: row.text };
        return { ...shared, role: 'assistant', answer: resolveAnswer(row.id, row.answer, byId) };
      });
      return { conversation: conversation(conv), messages };
    });
    res.json(detail);
  });

  router.delete('/conversations/:id', async (req, res) => {
    const id = validId(req.params.id);
    const ownerId: string = res.locals.ownerId;
    await withTransaction(db, async (client) => {
      await lockLibrary(client, ownerId);
      const deleted = await client.query('DELETE FROM conversations WHERE owner_id = $1 AND id = $2', [ownerId, id]);
      if (!deleted.rowCount) throw missing();
    });
    res.status(204).end();
  });

  router.get('/citations/:id', async (req, res) => {
    const { rows: [citation] } = await db.query<Citation>(`${citationSelection} AND s.id = $2`,
      [res.locals.ownerId, validId(req.params.id)]);
    if (!citation) throw missing();
    res.json({ citation });
  });

  router.post('/conversations/:id/messages', burstLimit(15, 60_000, true), async (req, res) => {
    const id = validId(req.params.id);
    const ownerId: string = res.locals.ownerId;
    const { question, clientRequestId } = readInput(questionSchema, req.body);
    const snapshot = await withTransaction(db, async (client) => {
      const revision = await lockLibrary(client, ownerId);
      const conv = await getConversation(client, ownerId, id);
      const replay = await replayAnswer(client, ownerId, id, clientRequestId, question);
      if (replay) return { replay };
      const { total, ready } = await scopeReadiness(client, ownerId, conv.scope);
      if ((conv.scope && ready !== total) || (total && !ready)) {
        throw new HttpError(409, 'DOCUMENT_NOT_READY', 'The selected documents are not ready. Check their status and try again.', true);
      }
      const { rows: [usage] } = await client.query<{ total: number }>(`SELECT count(*)::int AS total FROM messages
        WHERE owner_id = $1 AND conversation_id = $2 AND role = 'user'`, [ownerId, id]);
      if (usage.total >= maxTurns) throw new HttpError(413, 'MESSAGE_LIMIT_EXCEEDED', 'Start a new conversation to keep asking questions.');
      const { rows: previous } = await client.query<{ text: string }>(`SELECT text FROM messages
        WHERE owner_id = $1 AND conversation_id = $2 AND role = 'user' ORDER BY created_at DESC, id DESC LIMIT 4`, [ownerId, id]);
      return { revision, conv, ready, previous: previous.reverse().map(({ text }) => text) };
    });
    if (snapshot.replay) {
      res.json(snapshot.replay);
      return;
    }
    if (writing.has(id) || writing.size >= 4) {
      throw new HttpError(429, 'MESSAGE_IN_PROGRESS', 'Wait for the current answers and try again.', true);
    }
    writing.add(id);
    try {
      const candidate: GroundedAnswer = snapshot.ready ? await answerQuestion({
        db, ai, ownerId, documentIds: snapshot.conv.scope, question, previousQuestions: snapshot.previous,
      }) : { status: 'abstained', claims: [] };
      const answer = await withTransaction(db, async (client) => {
        if (await lockLibrary(client, ownerId) !== snapshot.revision) throw changed();
        const conv = await getConversation(client, ownerId, id);
        const replay = await replayAnswer(client, ownerId, id, clientRequestId, question);
        if (replay) return replay;
        const { rows: [usage] } = await client.query<{ total: number }>(`SELECT count(*)::int AS total FROM messages
          WHERE owner_id = $1 AND conversation_id = $2 AND role = 'user'`, [ownerId, id]);
        if (usage.total >= maxTurns) throw new HttpError(413, 'MESSAGE_LIMIT_EXCEEDED', 'Start a new conversation to keep asking questions.');
        return persistAnswer(client, ownerId, conv, snapshot.revision, clientRequestId, question, candidate);
      });
      res.json(answer);
    } finally {
      writing.delete(id);
    }
  });

  return router;
}
