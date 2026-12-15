# Proposed API contract

Use same-origin `/api`. Validate request and response shapes with shared TypeScript schemas. This is an implementation contract, not generated code: compatible route refinements are allowed if the UI, tests, and documentation remain consistent.

All private responses use no-store headers. Authentication is cookie-based. Session identity is the only source of owner ID. A missing/other-user object returns 404. Generic errors include `{ error: { code, message, requestId, retryable } }`; never return raw SQL, parser, or provider errors. Validate IDs, body sizes, pagination, and enum values.

## Auth

Use the chosen auth library's documented `/api/auth/*` routes and client. Required operations: signup, sign in, sign out, session inspection. Keep the server/client configuration consistent. Do not invent endpoints that the installed library does not supply.

## Library

- `GET /api/library`: revision, owned document summaries, safe usage/limit information.
- `POST /api/documents`: authenticated multipart upload, exactly one PDF, optional safe display name; returns 202 `{document, jobId, libraryRevision}` only after bytes/job persist.
- `GET /api/documents/:id`: status, version, page count, warnings, job progress; never returns raw blob in a list response.
- `POST /api/documents/:id/replace`: multipart new PDF; returns 202; atomically invalidates old evidence and chat history upon acceptance.
- `POST /api/documents/:id/retry`: retry a retryable failed ingestion belonging to the user; no duplicate chunks/publication.
- `DELETE /api/documents/:id`: authorized transactional deletion; success includes new revision and `historyCleared: true`. Retrying a completed deletion may return 404 without revealing anything.
- `GET /api/documents/:id/file`: current eligible file only; authenticated PDF bytes, safe filename headers, no-store. A replaced or deleted version is not reachable through an old URL. Implement byte-range support if required by the viewer, or deliberately load the bounded file as bytes.
- `GET /api/documents/:id/pages/:page`: authorized current page metadata/excerpt for source viewing; page is physical, 1-based.
- `GET /api/jobs/:id`: owner-only status/progress; no content payloads.

## Conversations and answers

- `POST /api/conversations`: create a conversation with explicit owned scope (`all` or a list of owned document IDs).
- `GET /api/conversations`: list only the user's current conversations with bounded pagination.
- `GET /api/conversations/:id`: messages and server-resolved source metadata; private/no-store.
- `POST /api/conversations/:id/messages`: `{question, clientRequestId}`. Bounded synchronous answer generation is acceptable. UI shows a pending state; final answer text appears only after validation. Persist an idempotency key or otherwise prevent duplicate messages from straightforward retries/double clicks.
- `DELETE /api/conversations/:id`: remove owned conversation/messages.
- `GET /api/citations/:id`: resolve an opaque message-bound citation; recheck owner and current-version eligibility. Do not accept a filename/page supplied by the model as proof of a source.

Question history and source scope are bounded server-side. Answer payload example:

```json
{
  "messageId": "uuid",
  "libraryRevision": "7",
  "status": "answered",
  "claims": [{"text": "The policy states 18 days of annual leave.", "citationIds": ["opaque-citation-id"]}],
  "citations": [{"id": "opaque-citation-id", "documentId": "uuid", "version": 1, "page": 1, "displayName": "policy.pdf", "excerpt": "..."}]
}
```

Render claims as text and citations as server-owned UI components. No browser/model-supplied URLs are trusted. The database bigint revision should serialize safely, for example as a decimal string.

## Error/status examples

- 400 `INVALID_REQUEST`, `INVALID_SCOPE`, `INVALID_PDF`.
- 401 `AUTH_REQUIRED`.
- 404 `NOT_FOUND`.
- 409 `DOCUMENT_SET_CHANGED`, `DOCUMENT_NOT_READY`.
- 413 `FILE_TOO_LARGE`, `DOCUMENT_LIMIT_EXCEEDED`.
- 422 `NEEDS_OCR`, `ENCRYPTED_PDF`, `UNSUPPORTED_LAYOUT` as appropriate; asynchronous parsing errors appear in the job/document status.
- 429 `RATE_LIMITED`, `AI_QUOTA_EXCEEDED` (with safe retry guidance).
- 503 `AI_UNAVAILABLE`, `STORAGE_CAPACITY_REACHED`.

A valid no-evidence answer is not a 500 and not the same as AI unavailability. Mixed/unsupported extraction warnings must not be hidden by a generic no-answer message.

## Operational endpoints

`GET /health/live` proves the process is alive. `GET /health/ready` verifies required app/database initialization without calling the AI provider. Detailed AI readiness and model verification belong in an operator CLI/check, not a public secret-bearing endpoint. No admin/test/debug routes exposed in the production app.
