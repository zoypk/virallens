import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool, PoolClient } from "pg";
import { advanceRevision, withTransaction } from "../db.js";
import { AiError, embeddingBatchSize, validatedVectors, type AiProvider } from "./ai.js";
import { extractPdfInWorker, PdfError } from "./pdf.js";

const maxAttempts = 4;
const renewEveryMs = 3_000;

interface RunnerOptions {
  db: Pool;
  ai: AiProvider;
  maxPages: number;
  maxChunks: number;
  maxOcrPages?: number;
  signal?: AbortSignal;
}

interface Job {
  id: string;
  owner_id: string;
  document_id: string;
  version_id: string;
  lease_token: string;
  attempts: number;
  total_chunks: number | null;
}

class LostLease extends Error {}

const identity = (job: Job) => [job.id, job.owner_id, job.document_id, job.version_id, job.lease_token];
const live = `j.id = $1 AND j.owner_id = $2 AND j.document_id = $3 AND j.version_id = $4
  AND j.lease_token = $5 AND j.lease_until > now()`;
const pending = `JOIN documents d ON d.id = j.document_id AND d.owner_id = j.owner_id
  JOIN document_versions v ON v.id = j.version_id AND v.owner_id = j.owner_id AND v.document_id = d.id
    AND v.version = d.current_version AND d.active_version_id IS NULL AND d.status IN ('processing','updating')`;

async function claim(db: Pool): Promise<Job | undefined> {
  const { rows } = await db.query<Job>(`
    WITH candidate AS (
      SELECT j.id FROM ingestion_jobs j ${pending}
      WHERE j.phase NOT IN ('done', 'failed', 'cancelled') AND j.next_attempt_at <= now()
        AND (j.lease_until IS NULL OR j.lease_until <= now())
      ORDER BY j.next_attempt_at, j.created_at, j.id
      LIMIT 1 FOR UPDATE OF j SKIP LOCKED
    )
    UPDATE ingestion_jobs j
    SET phase = CASE WHEN j.total_chunks IS NULL THEN 'extracting' ELSE 'embedding' END,
      lease_token = $1, lease_until = now() + interval '45 seconds', attempts = j.attempts + 1,
      error_code = NULL, retryable = false, updated_at = now(),
      pages_done = CASE WHEN j.total_chunks IS NULL THEN 0 ELSE j.pages_done END
    FROM candidate WHERE j.id = candidate.id
    RETURNING j.id, j.owner_id, j.document_id, j.version_id, j.lease_token, j.attempts, j.total_chunks
  `, [randomUUID()]);
  return rows[0];
}

async function checkpoint<T>(db: Pool, job: Job, work: (client: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(db, async (client) => {
    // Mutations, publication and answer finalization all lock the library first.
    const library = await client.query("SELECT 1 FROM user_libraries WHERE user_id = $1 FOR UPDATE", [job.owner_id]);
    if (!library.rowCount) throw new LostLease();
    const current = await client.query(`
      SELECT 1 FROM ingestion_jobs j ${pending} WHERE ${live} FOR UPDATE OF j
    `, identity(job));
    if (!current.rowCount) throw new LostLease();
    return work(client);
  });
}

export async function runIngestionJob({ db, ai, maxPages, maxChunks, maxOcrPages, signal }: RunnerOptions): Promise<boolean> {
  if (signal?.aborted) return false;
  const job = await claim(db);
  if (!job) return false;
  const local = new AbortController();
  const lifetime = signal ? AbortSignal.any([signal, local.signal]) : local.signal;
  let progress: { done: number; total: number; chunking?: boolean } | undefined;
  let heartbeat: Promise<void> | undefined;
  const interval = setInterval(() => {
    if (heartbeat || lifetime.aborted) return;
    heartbeat = db.query(`
      UPDATE ingestion_jobs j SET lease_until = now() + interval '45 seconds', updated_at = now(),
        phase = CASE WHEN phase = 'extracting' AND $8 THEN 'chunking' ELSE phase END,
        pages_done = CASE WHEN phase = 'extracting' THEN coalesce($6, pages_done) ELSE pages_done END,
        total_pages = CASE WHEN phase = 'extracting' THEN coalesce($7, total_pages) ELSE total_pages END
      WHERE ${live}
    `, [...identity(job), progress?.done ?? null, progress?.total ?? null, progress?.chunking ?? false])
      .then(({ rowCount }) => { if (!rowCount) local.abort(new LostLease()); })
      .catch(() => local.abort(new AiError("AI_UNAVAILABLE")))
      .finally(() => { heartbeat = undefined; });
  }, renewEveryMs);
  interval.unref();

  try {
    lifetime.throwIfAborted();
    if (job.attempts > maxAttempts) throw new AiError("AI_UNAVAILABLE");

    if (job.total_chunks === null) {
      const { rows } = await db.query<{ bytes: Buffer }>(`
        SELECT b.bytes FROM ingestion_jobs j ${pending}
        JOIN document_blobs b ON b.version_id = j.version_id AND b.owner_id = j.owner_id
        WHERE ${live}
      `, identity(job));
      if (!rows.length) throw new LostLease();
      const { pages, warnings, chunks } = await extractPdfInWorker(rows[0].bytes, maxPages, maxChunks,
        (state) => { progress = state; }, { signal: lifetime, maxOcrPages });
      lifetime.throwIfAborted();
      await checkpoint(db, job, async (client) => {
        await client.query(`
          INSERT INTO document_pages (version_id, owner_id, page, text, layout)
          SELECT $1, $2, page, text, layout
          FROM jsonb_to_recordset($3::jsonb) AS p(page int, text text, layout jsonb)
        `, [job.version_id, job.owner_id, JSON.stringify(pages)]);
        await client.query(`
          INSERT INTO chunks (id, version_id, owner_id, document_id, page, ordinal, text)
          SELECT id, $1, $2, $3, page, ordinal, text
          FROM jsonb_to_recordset($4::jsonb) AS c(id uuid, page int, ordinal int, text text)
        `, [job.version_id, job.owner_id, job.document_id,
          JSON.stringify(chunks.map((chunk) => ({ id: randomUUID(), ...chunk })))]);
        await client.query(`
          UPDATE document_versions SET page_count = $3, warnings = $4::jsonb, embedding_model = $5
          WHERE id = $1 AND owner_id = $2
        `, [job.version_id, job.owner_id, pages.length, JSON.stringify(warnings), ai.embeddingModel]);
        await client.query(`
          UPDATE ingestion_jobs SET phase = 'embedding', total_chunks = $3, chunks_done = 0,
            total_pages = $4, pages_done = $4, updated_at = now()
          WHERE id = $1 AND owner_id = $2
        `, [job.id, job.owner_id, chunks.length, pages.length]);
      });
    } else {
      const { rows } = await db.query<{ embedding_model: string }>(`
        SELECT v.embedding_model FROM ingestion_jobs j ${pending} WHERE ${live}
      `, identity(job));
      if (!rows.length) throw new LostLease();
      if (rows[0].embedding_model !== ai.embeddingModel) throw new AiError("EMBEDDING_MODEL_MISMATCH", false);
    }

    for (;;) {
      lifetime.throwIfAborted();
      const { rows } = await db.query<{ id: string; text: string }>(`
        SELECT c.id, c.text FROM ingestion_jobs j ${pending}
        JOIN chunks c ON c.version_id = j.version_id AND c.owner_id = j.owner_id AND c.document_id = j.document_id
        WHERE ${live} AND c.embedding IS NULL
        ORDER BY c.page, c.ordinal LIMIT $6
      `, [...identity(job), embeddingBatchSize]);
      if (!rows.length) break;
      const vectors = validatedVectors(await ai.embed(rows.map(({ text }) => text), lifetime), rows.length);
      lifetime.throwIfAborted();
      await checkpoint(db, job, async (client) => {
        const result = await client.query(`
          UPDATE chunks c SET embedding = batch.embedding::vector
          FROM jsonb_to_recordset($3::jsonb) AS batch(id uuid, embedding text)
          WHERE c.version_id = $1 AND c.owner_id = $2 AND c.id = batch.id AND c.embedding IS NULL
        `, [job.version_id, job.owner_id, JSON.stringify(rows.map(({ id }, i) => ({ id, embedding: JSON.stringify(vectors[i]) })))]);
        if (result.rowCount !== rows.length) throw new LostLease();
        await client.query(`
          UPDATE ingestion_jobs SET chunks_done = chunks_done + $3, updated_at = now()
          WHERE id = $1 AND owner_id = $2
        `, [job.id, job.owner_id, rows.length]);
      });
    }

    await checkpoint(db, job, (client) => client.query(`
      UPDATE ingestion_jobs SET phase = 'publishing', updated_at = now() WHERE id = $1 AND owner_id = $2
    `, [job.id, job.owner_id]));
    await checkpoint(db, job, async (client) => {
      const complete = await client.query(`
        SELECT 1 FROM ingestion_jobs j ${pending} WHERE ${live}
          AND j.total_pages = j.pages_done AND v.page_count = j.total_pages AND v.embedding_model = $6
          AND j.total_chunks > 0 AND j.total_chunks = j.chunks_done
          AND (SELECT count(*) FROM document_pages p WHERE p.owner_id = j.owner_id AND p.version_id = j.version_id)
              = j.total_pages
          AND (SELECT count(*) FROM chunks c WHERE c.owner_id = j.owner_id AND c.version_id = j.version_id
            AND c.embedding IS NOT NULL) = j.total_chunks
          AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.owner_id = j.owner_id AND c.version_id = j.version_id
            AND c.embedding IS NULL)
      `, [...identity(job), ai.embeddingModel]);
      if (!complete.rowCount) throw new AiError("AI_UNAVAILABLE");
      await client.query(`
        UPDATE documents SET active_version_id = $3, status = 'ready', updated_at = now()
        WHERE id = $1 AND owner_id = $2
      `, [job.document_id, job.owner_id, job.version_id]);
      await client.query(`
        UPDATE ingestion_jobs SET phase = 'done', lease_token = NULL, lease_until = NULL, updated_at = now()
        WHERE id = $1 AND owner_id = $2
      `, [job.id, job.owner_id]);
      await advanceRevision(client, job.owner_id);
    });
  } catch (error) {
    if (error instanceof LostLease || local.signal.reason instanceof LostLease) return true;
    const failure = error instanceof PdfError || error instanceof AiError ? error : new AiError("AI_UNAVAILABLE");
    const retryable = failure instanceof AiError && failure.retryable;
    const stopping = signal?.aborted ?? false;
    const willRetry = stopping || retryable && job.attempts < maxAttempts;
    const retryDelay = stopping ? 0 : Math.max(10 * 2 ** Math.min(job.attempts - 1, maxAttempts),
      failure instanceof AiError ? failure.retryAfterSeconds ?? 0 : 0);
    try {
      await checkpoint(db, job, async (client) => {
        await client.query(`
          UPDATE ingestion_jobs SET phase = $3, error_code = $4, retryable = $5,
            next_attempt_at = now() + make_interval(secs => $6), lease_token = NULL, lease_until = NULL,
            attempts = greatest(0, attempts - $7), updated_at = now()
          WHERE id = $1 AND owner_id = $2
        `, [job.id, job.owner_id, willRetry ? "retry_wait" : "failed", stopping ? null : failure.code,
          retryable, retryDelay, stopping ? 1 : 0]);
        if (!willRetry) {
          if (failure instanceof PdfError && failure.page !== undefined &&
              (failure.code === "NEEDS_OCR" || failure.code === "IMAGE_LIMIT_EXCEEDED" || failure.code.startsWith("OCR_"))) {
            const location = failure.code === "NEEDS_OCR" ? `PDF page ${failure.page} needs OCR.`
              : failure.code === "IMAGE_LIMIT_EXCEEDED" ? `Images on PDF page ${failure.page} exceed the scan size limit.`
                : `OCR stopped at PDF page ${failure.page}.`;
            await client.query(`
              UPDATE document_versions SET warnings = jsonb_build_array($3::text)
              WHERE id = $1 AND owner_id = $2
            `, [job.version_id, job.owner_id, location]);
          }
          await client.query(`
            UPDATE documents SET status = 'failed', updated_at = now() WHERE id = $1 AND owner_id = $2
          `, [job.document_id, job.owner_id]);
        }
      });
    } catch (checkpointError) {
      if (!(checkpointError instanceof LostLease)) throw checkpointError;
    }
  } finally {
    clearInterval(interval);
    await heartbeat;
  }
  return true;
}

export function startIngestionRunner(options: RunnerOptions): () => Promise<void> {
  const shutdown = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, shutdown.signal]) : shutdown.signal;
  const loop = (async () => {
    while (!signal.aborted) {
      try {
        if (await runIngestionJob({ ...options, signal })) continue;
      } catch {
        if (!signal.aborted) console.error("INGESTION_RUNNER_DATABASE_ERROR");
      }
      await delay(1_000, undefined, { signal }).catch(() => undefined);
    }
  })();
  return async () => {
    shutdown.abort();
    await loop;
  };
}
