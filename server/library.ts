import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { DocumentSummary, Job, Library } from '../shared/api.js';
import type { AppConfig } from './config.js';
import { advanceRevision, lockLibrary, withTransaction } from './db.js';
import { burstLimit, type Handler, HttpError, missing, positiveInt, readInput, validId } from './http.js';

const jobProjection = `jsonb_build_object(
  'id', j.id, 'phase', j.phase, 'pagesDone', j.pages_done, 'totalPages', j.total_pages,
  'chunksDone', j.chunks_done, 'totalChunks', j.total_chunks, 'errorCode', j.error_code, 'retryable', j.retryable
)`;

const documentSelection = `SELECT d.id, d.display_name AS "displayName", d.current_version AS version, d.status,
  v.page_count AS "pageCount", v.warnings, CASE WHEN j.id IS NOT NULL THEN ${jobProjection} END AS job,
  d.updated_at AS "updatedAt"
  FROM documents d JOIN document_versions v
    ON v.owner_id = d.owner_id AND v.document_id = d.id AND v.version = d.current_version
  LEFT JOIN ingestion_jobs j ON j.owner_id = v.owner_id AND j.version_id = v.id`;

const currentVersion = `JOIN document_versions v ON v.owner_id = d.owner_id AND v.document_id = d.id
  AND v.id = d.active_version_id AND v.version = d.current_version`;

type DocumentRow = Omit<DocumentSummary, 'updatedAt'> & { updatedAt: Date };

function summary(row: DocumentRow): DocumentSummary {
  return { ...row, updatedAt: row.updatedAt.toISOString() };
}

async function getDocument(db: Pool | PoolClient, ownerId: string, id: string) {
  const { rows } = await db.query<DocumentRow>(`${documentSelection} WHERE d.owner_id = $1 AND d.id = $2`, [ownerId, id]);
  if (!rows[0]) throw missing();
  return summary(rows[0]);
}

async function getUsage(db: PoolClient, ownerId: string, except: string | null = null) {
  const { rows } = await db.query<{ documents: number; bytes: string }>(`
    SELECT count(*)::int AS documents, coalesce(sum(b.byte_length), 0)::text AS bytes
    FROM documents d JOIN document_versions v
      ON v.owner_id = d.owner_id AND v.document_id = d.id AND v.version = d.current_version
    JOIN document_blobs b ON b.owner_id = d.owner_id AND b.version_id = v.id
    WHERE d.owner_id = $1 AND d.id IS DISTINCT FROM $2::uuid`, [ownerId, except]);
  return { documents: rows[0].documents, bytes: Number(rows[0].bytes) };
}

async function reserveCapacity(client: PoolClient, config: AppConfig, addedBytes: number) {
  // Serialize admissions across accounts and leave headroom for staged content, vectors and indexes.
  await client.query('SELECT pg_advisory_xact_lock(65142, 2)');
  const { rows } = await client.query<{ used: string; pending: number }>(`
    SELECT pg_database_size(current_database())::text AS used,
      (SELECT count(*)::int FROM ingestion_jobs WHERE phase NOT IN ('failed', 'cancelled', 'done')) AS pending`);
  const headroom = 2 * 1024 ** 2 + config.maxChunks * 8192;
  if (Number(rows[0].used) + addedBytes + headroom * (rows[0].pending + 1) > config.maxDatabaseBytes) {
    throw new HttpError(503, 'STORAGE_CAPACITY_REACHED', 'Storage is near capacity. Try again later.', true);
  }
}

const uploadFields = z.object({ displayName: z.string().max(512).optional() }).strict();
const versionQuery = z.object({ version: positiveInt.optional() }).strict();

async function acceptUpload(db: Pool, config: AppConfig, ownerId: string, body: unknown, file: Express.Multer.File | undefined, replaceId?: string) {
  const { displayName } = readInput(uploadFields, body);
  if (!file || !/^%PDF-\d\.\d/.test(file.buffer.subarray(0, 8).toString('latin1'))) {
    throw new HttpError(400, 'INVALID_PDF', 'Choose a valid PDF file.');
  }
  const rawName = (displayName ?? file.originalname).replace(/[\p{Cc}\p{Cf}/\\]/gu, ' ').replace(/\s+/gu, ' ').trim();
  const name = Array.from(rawName).slice(0, 160).join('') || 'Document.pdf';
  const id = replaceId ?? randomUUID();
  const versionId = randomUUID();
  const jobId = randomUUID();
  const hash = createHash('sha256').update(file.buffer).digest('hex');

  return withTransaction(db, async (client) => {
    await lockLibrary(client, ownerId);
    let version = 1;
    if (replaceId) {
      const { rows } = await client.query<{ current_version: number }>(`
        SELECT current_version FROM documents WHERE owner_id = $1 AND id = $2 FOR UPDATE`, [ownerId, id]);
      if (!rows[0]) throw missing();
      version = rows[0].current_version + 1;
    }

    const usage = await getUsage(client, ownerId, replaceId ?? null);
    if (usage.documents >= config.limits.maxDocumentsPerUser || usage.bytes + file.size > config.limits.maxBytesPerUser) {
      throw new HttpError(413, 'DOCUMENT_LIMIT_EXCEEDED', 'Your library has reached its document or storage limit.');
    }
    await reserveCapacity(client, config, file.size);

    if (replaceId) {
      await client.query(`UPDATE documents SET display_name = $3, current_version = $4, active_version_id = NULL,
        status = 'updating', updated_at = now() WHERE owner_id = $1 AND id = $2`, [ownerId, id, name, version]);
      await client.query('DELETE FROM conversations WHERE owner_id = $1', [ownerId]);
      await client.query('DELETE FROM document_versions WHERE owner_id = $1 AND document_id = $2', [ownerId, id]);
    } else {
      await client.query(`INSERT INTO documents (id, owner_id, display_name, current_version, status)
        VALUES ($1, $2, $3, $4, 'processing')`, [id, ownerId, name, version]);
    }
    await client.query(`INSERT INTO document_versions (id, owner_id, document_id, version, sha256)
      VALUES ($1, $2, $3, $4, $5)`, [versionId, ownerId, id, version, hash]);
    await client.query(`INSERT INTO document_blobs (version_id, owner_id, bytes, byte_length)
      VALUES ($1, $2, $3, $4)`, [versionId, ownerId, file.buffer, file.size]);
    await client.query(`INSERT INTO ingestion_jobs (id, owner_id, document_id, version_id)
      VALUES ($1, $2, $3, $4)`, [jobId, ownerId, id, versionId]);
    const libraryRevision = await advanceRevision(client, ownerId);
    const document = await getDocument(client, ownerId, id);
    return { document, jobId, libraryRevision };
  });
}

export function libraryRoutes(db: Pool, config: AppConfig) {
  const router = Router();
  const parseUpload = multer({
    limits: { fileSize: config.limits.maxUploadBytes + 1, files: 1, fields: 1, fieldSize: 2048, parts: 3, headerPairs: 20 },
  }).single('file');
  const uploadBurst = burstLimit(12, 60_000, true);
  let pendingUploads = 0;

  const upload = (replace: boolean): Handler => async (req, res) => {
    const id = replace ? validId(req.params.id) : undefined;
    if (id) await getDocument(db, res.locals.ownerId, id);
    if (!req.is('multipart/form-data')) throw new HttpError(400, 'INVALID_REQUEST', 'Upload a single PDF file.');
    if (pendingUploads >= 4) throw new HttpError(429, 'RATE_LIMITED', 'Uploads are busy. Try again shortly.', true);
    pendingUploads += 1;
    try {
      await new Promise<void>((resolve, reject) => parseUpload(req, res, (error: unknown) => {
        if (!error) resolve();
        else if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
          reject(new HttpError(413, 'FILE_TOO_LARGE', 'The PDF is larger than the upload limit.'));
        } else reject(new HttpError(400, 'INVALID_REQUEST', 'Upload a single PDF file with an optional display name.'));
      }));
      if (req.file && req.file.size > config.limits.maxUploadBytes) {
        throw new HttpError(413, 'FILE_TOO_LARGE', 'The PDF is larger than the upload limit.');
      }
      res.status(202).json(await acceptUpload(db, config, res.locals.ownerId, req.body, req.file, id));
    } finally {
      pendingUploads -= 1;
    }
  };

  router.get('/library', async (_req, res) => {
    const ownerId: string = res.locals.ownerId;
    const library = await withTransaction(db, async (client): Promise<Library> => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const { rows: [library] } = await client.query<{ revision: string }>(
        'SELECT revision::text FROM user_libraries WHERE user_id = $1', [ownerId]);
      const { rows } = await client.query<DocumentRow>(`${documentSelection} WHERE d.owner_id = $1 ORDER BY d.created_at DESC, d.id`, [ownerId]);
      return {
        revision: library?.revision ?? '0', documents: rows.map(summary), usage: await getUsage(client, ownerId),
        limits: config.limits, aiConfigured: config.aiConfigured,
      };
    });
    res.json(library);
  });

  router.post('/documents', uploadBurst, upload(false));
  router.post('/documents/:id/replace', uploadBurst, upload(true));

  router.get('/documents/:id', async (req, res) => {
    res.json({ document: await getDocument(db, res.locals.ownerId, validId(req.params.id)) });
  });

  router.post('/documents/:id/retry', uploadBurst, async (req, res) => {
    const id = validId(req.params.id);
    const ownerId: string = res.locals.ownerId;
    const result = await withTransaction(db, async (client) => {
      await lockLibrary(client, ownerId);
      const document = await getDocument(client, ownerId, id);
      if (document.status !== 'failed' || !document.job?.retryable) {
        throw new HttpError(409, 'NOT_RETRYABLE', 'This document cannot be retried. Replace the file to try again.');
      }
      await reserveCapacity(client, config, 0);
      const jobId = document.job.id;
      await client.query(`UPDATE ingestion_jobs SET phase = 'queued', attempts = 0, lease_token = NULL,
        lease_until = NULL, next_attempt_at = now(), error_code = NULL, retryable = false, updated_at = now()
        WHERE owner_id = $1 AND id = $2 AND document_id = $3 AND phase = 'failed'`, [ownerId, jobId, id]);
      const status = document.version === 1 ? 'processing' : 'updating';
      await client.query('UPDATE documents SET status = $3, updated_at = now() WHERE owner_id = $1 AND id = $2', [ownerId, id, status]);
      const libraryRevision = await advanceRevision(client, ownerId);
      return { document: await getDocument(client, ownerId, id), jobId, libraryRevision };
    });
    res.status(202).json(result);
  });

  router.delete('/documents/:id', async (req, res) => {
    const id = validId(req.params.id);
    const ownerId: string = res.locals.ownerId;
    const libraryRevision = await withTransaction(db, async (client) => {
      await lockLibrary(client, ownerId);
      const deleted = await client.query('DELETE FROM documents WHERE owner_id = $1 AND id = $2', [ownerId, id]);
      if (!deleted.rowCount) throw missing();
      await client.query('DELETE FROM conversations WHERE owner_id = $1', [ownerId]);
      return advanceRevision(client, ownerId);
    });
    res.json({ libraryRevision, historyCleared: true });
  });

  router.get('/documents/:id/file', async (req, res) => {
    const { version } = readInput(versionQuery, req.query);
    const { rows: [file] } = await db.query<{ bytes: Buffer; display_name: string }>(`
      SELECT b.bytes, d.display_name FROM documents d ${currentVersion}
      JOIN document_blobs b ON b.owner_id = v.owner_id AND b.version_id = v.id
      WHERE d.owner_id = $1 AND d.id = $2 AND d.status = 'ready' AND ($3::int IS NULL OR v.version = $3)`,
    [res.locals.ownerId, validId(req.params.id), version ?? null]);
    if (!file) throw missing();
    const name = /\.pdf$/i.test(file.display_name) ? file.display_name : `${file.display_name}.pdf`;
    res.attachment(name).type('application/pdf');
    res.set('Content-Security-Policy', "sandbox; default-src 'none'");
    res.set('Content-Length', String(file.bytes.length));
    res.end(file.bytes);
  });

  router.get('/documents/:id/pages/:page', async (req, res) => {
    const { version } = readInput(versionQuery, req.query);
    const { rows: [page] } = await db.query(`SELECT p.page, p.text, v.version, d.id AS "documentId",
      coalesce(p.layout->'ocr' = 'true'::jsonb, false) AS ocr
      FROM documents d ${currentVersion} JOIN document_pages p ON p.owner_id = v.owner_id AND p.version_id = v.id
      WHERE d.owner_id = $1 AND d.id = $2 AND d.status = 'ready' AND p.page = $3 AND ($4::int IS NULL OR v.version = $4)`,
    [res.locals.ownerId, validId(req.params.id), readInput(positiveInt, req.params.page), version ?? null]);
    if (!page) throw missing();
    res.json({ page });
  });

  router.get('/jobs/:id', async (req, res) => {
    const { rows: [row] } = await db.query<{ job: Job }>(`SELECT ${jobProjection} AS job
      FROM ingestion_jobs j JOIN document_versions v ON v.owner_id = j.owner_id AND v.id = j.version_id
      JOIN documents d ON d.owner_id = v.owner_id AND d.id = v.document_id AND d.current_version = v.version
      WHERE j.owner_id = $1 AND j.id = $2`, [res.locals.ownerId, validId(req.params.id)]);
    if (!row) throw missing();
    res.json(row);
  });

  return router;
}
