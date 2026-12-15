# Architecture and data lifecycle

## Deployment and repository

One Express process serves a statically exported Next.js app and `/api/*`. The process also supervises a bounded ingestion runner; heavy parsing should run in a Node worker thread or child process with time/memory bounds so it cannot freeze HTTP handling. Postgres is a separate managed database, not a database process inside the Render app container. Cloudflare is accessed through server-side HTTPS requests only.

Suggested monorepo:

```text
apps/web/                 Next.js + Tailwind
apps/api/                 Express, auth, API, job runner
packages/shared/          schemas and public types
packages/rag/             extraction, chunking, retrieval, providers, grounding
packages/db/              migrations, queries, tenant-scoped repositories
scripts/                  TypeScript setup, checks, fixture/test helpers
fixtures/                 tests only; not a production knowledge source
docs/                     decisions, test evidence, AI log, submission material
Dockerfile
compose.yaml
render.yaml
.env.example
```

Use pnpm workspaces, a committed lockfile, Vitest, and Playwright unless a justified alternative substantially simplifies compatibility. Keep build tooling small. SQL migrations and deployment configuration are naturally not TypeScript; application, test, and operational program logic should be.

## Suggested data model

Use explicit foreign keys, cascading deletion where appropriate, timestamps, bounded text fields, and indexes for ownership/current-version lookup. Store PDF bytes in a separate blob table so ordinary lists and joins never load the blob accidentally. Use library-required auth tables rather than inventing a conflicting auth schema.

- Auth tables: generated/checked-in schema required by the chosen Better Auth version.
- `user_libraries`: `user_id` (same type as auth user ID), `revision bigint`, usage/reservation counters.
- `documents`: UUID, owner ID, display name, current monotonic version number, nullable `active_version_id`, state, timestamps.
- `document_versions`: UUID, document/owner IDs, version number, SHA-256, page count, extraction status/warnings, embedding model/dimension, timestamps.
- `document_blobs`: version ID, owner ID, bytes (`bytea`), byte length, content type.
- `document_pages`: version ID, owner ID, physical 1-based page index, text and compact structured layout/extraction metadata.
- `chunks`: UUID, owner/document/version IDs, physical page index, ordinal, text, optional bounding boxes/section/table metadata, embedding `vector(768)` for the default model, generated or maintained full-text-search column.
- `ingestion_jobs`: UUID, owner/document/version IDs, state/phase, attempt count, lease token/deadline, progress, retry time, sanitized error code. Do not copy source content into job payloads.
- `conversations`: UUID, owner ID, revision/scope metadata, title, timestamps.
- `messages`: UUID, conversation/owner IDs, role, text or structured answer, source metadata, timestamps, optional unique client request key.
- `message_sources`: message/chunk/version references and provenance needed for validation. Avoid an unnecessary second retained copy of source text.

Validate cross-table owner consistency. Composite foreign keys or carefully tested repository methods can prevent mismatched owner/document/version rows. Hash-based deduplication is per user, not global. Default vector dimension must match the selected model; changing the embedding model requires an explicit re-index, not mixing incompatible vectors.

## Access boundary

Every user-facing repository method requires a verified `ownerId`. SQL includes that predicate before filtering/ranking; all joins preserve ownership. Scope all IDs requested by the browser. Return an indistinguishable 404 for absent and other-user objects. Never fetch global top-K chunks then filter in JavaScript.

The application database is not directly available to browser clients. RLS is optional defense-in-depth in this demo, not a substitute for scoped repositories. Do not claim RLS is effective when queries run as a bypassing/owning role. Document the actual boundary and test it.

## Durable ingestion

1. Validate upload bounds and basic file signature. Authenticate before consuming a large body. Parse enough metadata safely to reject obvious invalid input, but do not do unbounded work in the request handler.
2. In a transaction, reserve quota, persist bytes + version + job, increment the library revision, and commit. Return 202 only after durable acceptance.
3. A bounded runner claims one eligible job with a lease and locking such as `FOR UPDATE SKIP LOCKED`. Do not hold the row transaction during extraction or network requests. Renew leases and prevent overlapping claims inside the single process.
4. Parse in an isolated execution context, store page/chunk checkpoints, embed in small batches, and use deterministic chunk keys or unique constraints/upserts to prevent duplicate work.
5. Every checkpoint and publication checks that the job/version still exists, is eligible, and is owned by the same user. Deletion/replacement cancels publication. A lease token guards against an older worker publishing after a retry claimed the job.
6. A short transaction publishes all-or-nothing: validate expected job/version/state, mark the new version active/ready, release reservations, and increment revision. Partial indexes remain ineligible.
7. On startup and periodically, reclaim expired leases. Retry transient provider failures with bounded backoff and a retry-after time; terminal parser failures require clear user action. Do not retry quota errors in a tight loop.

On shutdown, stop claiming jobs and release or let leases expire safely. The process can sleep: durable jobs resume after wake. Do not claim reliable background progress while a free Render instance is asleep.

## Replacement

Replacement is explicit via the document's Replace action. Matching filenames alone never silently replace another document. Validate the new upload and quota before accepting the replacement.

In the acceptance transaction, lock the document/library row; increment the version; set the document to `updating` with no eligible active version; cancel old jobs; clear the account's conversations/messages; and persist the new bytes/job. Superseded versions, blobs, pages, and chunks can be hard-deleted in this same transaction for this MVP, eliminating a history/retention feature. Keep only metadata needed to show the new version number; no old content is available through the API.

Once accepted, failure leaves a visible failed update, not an automatic rollback to stale content. The user can retry or upload again. State this trade-off in the UI. Invalid files rejected before acceptance do not mutate the existing document.

## Deletion

In a transaction, lock the library/document, increment revision, cancel/delete jobs, delete all user conversations/messages (disclosed MVP simplification), and delete the document with cascading blob/page/chunk/vector/version deletion. Release reservations. Return success only after application-controlled database rows are removed. An ingestion process already holding bytes may finish a local calculation, but must not reinsert or publish deleted content.

No persistent upload files or content caches are permitted. Temporary parse buffers/files must be cleaned up. SQL deletion is not secure overwrite of database pages/WAL or provider-retained backups; describe this accurately. Bytes already delivered to a browser or submitted to an inference service cannot be recalled.

## Answer/mutation concurrency

Record a `library_revision` and the eligible evidence set at retrieval. Do not keep a database transaction open across provider calls. Before persisting the final answer, begin a short transaction, lock the library row, compare revision, and re-check cited chunks/versions/ownership. If anything changed, discard the candidate and return `DOCUMENT_SET_CHANGED`; do not persist a stale answer.

Replacement/deletion and answer finalization use the same row-lock/revision discipline. Define the guarantee at answer finalization: if a mutation committed first, a stale answer cannot finalize after it. Already-finalized/in-flight network responses cannot be retroactively recalled. Client-side revision checks, focus revalidation, and no-store headers keep the UI from intentionally displaying retained stale history. Test the race with deterministic synchronization hooks inside the test harness, not public debug endpoints.

## Conversation context

Use a bounded recent question history for resolving follow-up references. Previous assistant messages are not authoritative evidence and should not be fed back as facts. Retrieve again for each question. Clear all retained conversations for the account on replacement/deletion; a fresh conversation is required afterwards. Record selected-document scope and reject foreign IDs rather than silently expanding scope.
