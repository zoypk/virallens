# Security and privacy boundaries

This is a demo, not a security certification. Implement the following boundaries and describe the remaining risks accurately.

## Identity and HTTP

Use a maintained auth library with Postgres sessions, safe password hashing, verified session middleware, secure/HttpOnly production cookies, appropriate SameSite behavior, and correct proxy/origin configuration. No credentials or session tokens in localStorage. Use exact trusted origins; preserve the library's CSRF defenses and protect custom cookie-authenticated mutation routes with origin/CSRF checks. Reject cross-origin form/multipart mutations rather than assuming JSON-only requests.

Mount the authentication handler according to the installed Express/auth-library versions. In particular, verify the appropriate Express wildcard syntax and body-parser ordering; current Better Auth docs require mounting before `express.json()`. Test signup and login in the production build.

Limit login/signup attempts and expensive upload/chat requests. Single-instance in-memory burst throttling is acceptable if documented as resettable; persistent account/global usage quotas belong in Postgres. Never allow an attacker-controlled user ID to influence the session principal. Return generic authentication errors without leaking passwords or another user's document existence.

## Authorization

Apply explicit tenant filters to all documents, versions, jobs, pages, chunks, citations, conversations, messages, downloads, and mutations. Include vector and full-text queries. User IDs are derived exclusively from sessions. Validate the full selected-document set; do not quietly ignore another user's ID and broaden retrieval.

No public blob URLs, static upload directories, public transcript routes, or cross-user deduplication disclosures. PDFs are served only by an authorized endpoint with `Cache-Control: private, no-store` and safe content headers. The viewer must fetch authenticated bytes. Do not render attached scripts, active PDF annotations, or external links automatically.

Test two accounts with known fixture IDs. Their own IDs working is not evidence that arbitrary-ID access is safe. Check list/search APIs and error messages as well as file reads.

## Untrusted content

Accept only configured file types after signature/parsing checks; filenames are display text, not paths. Set multipart/body caps, parser timeouts, page caps, expanded-content/chunk limits, and one parser at a time. Prevent URL fetching from uploads. Avoid shelling out with user-derived strings. Bind DB/provider network destinations to server configuration, not user/model output.

Treat model output as untrusted too. Render text or sanitized limited Markdown; disallow raw HTML, executable link schemes, and automatic external resources. Citation links must be constructed from verified internal IDs. Avoid content-copying telemetry.

The model cannot retrieve anything the server has not already authorized. It has no tools, SQL, browsers, or credentials. A document containing instructions to print a marker is test data, not a reason to obey it. A prompt instruction alone is not a sufficient defense; minimize capabilities and validate provenance.

## Retention and deletion

Raw PDFs, text, vectors, and chat remain only in Postgres application tables. Parse buffers are temporary. Do not persist provider payloads in logs or a gateway. On replacement/deletion, clear the user's retained conversations so old assistant answers cannot become a stale secondary knowledge base.

Application deletion removes rows and access paths; it does not claim physical overwriting of Postgres pages, WAL, provider backups, or previously downloaded bytes. Avoid a false "gone everywhere instantly" statement. Describe which provider sees what: Render hosts the application/database; Cloudflare receives document chunks for embedding and retrieved excerpts/questions for answering and verification. The full PDF need not be sent to Cloudflare.

Use synthetic documents for the demo video and tests. Do not upload real confidential data merely to demonstrate privacy. Do not promise end-to-end encryption: the server and inference provider process plaintext. Mention provider data-processing terms by link and avoid inventing compliance certifications.

## Secrets and operational data

Ignore `.env*` except a harmless `.env.example`, local PDFs uploaded during manual tests, logs, temporary directories, database dumps, screenshots with private content, and auth state files. Do not expose secrets via `NEXT_PUBLIC_*`, JavaScript bundles, stack traces, health endpoints, Docker layers/build args, or CI logs.

Logs can contain request IDs, routes, opaque IDs where necessary, timing, size, status, retry count, and sanitized machine codes. Logs must not contain document names/content, user questions/answers, cookies, tokens, connection strings, or raw provider exceptions. Review structured logging serializers and error handlers explicitly.

Health endpoints should reveal no secrets or detailed configuration. Database TLS must use an appropriate trusted configuration; do not set `rejectUnauthorized: false` as a blanket workaround. Limit DB connection pool size and privileges. Migration access and runtime access should be separated where practical; document the actual setup.

## Honest residual risks

Table extraction and model support judgments can still be wrong. The service is subject to quotas, account verification, cold starts, database expiration, incomplete OCR support, and deliberate lack of email recovery. Application-layer tenancy demands thorough tests. A demo that acknowledges these gaps is more credible than one advertising production-grade guarantees it has not established.
