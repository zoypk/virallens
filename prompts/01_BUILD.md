# Build ViralLens into a submission-ready application

You are implementing a take-home project, not proposing one. Build the complete application in this repository. Use `AGENTS.md` and `specs/` as the implementation contract. Read them before writing code, then execute the work in milestones. Do not stop after scaffolding or return a plan in place of the app.

## Product and constraints

Build ViralLens: users sign up, upload their own PDFs, and chat with those documents using retrieval-augmented generation. It must work on documents not present in this repository. Priorities are accurate source-linked answers, user isolation, current-document retrieval, table-aware extraction, resistance to instructions inside documents, and deletion of retained derivatives.

This only needs to survive the demo/review window. Free hosting, no credit card, few moving parts, and acceptable cold starts are constraints. Do not implement production-scale infrastructure. Use one Render application and one Render Postgres database; call Cloudflare Workers AI directly over REST. Account provisioning and real credentials are human steps. Do not create paid resources or claim that deployment happened without evidence.

## Required implementation

- TypeScript throughout application and tests, Next.js + Tailwind frontend, Express backend.
- Static-export Next.js and serve it through Express at the same origin. Use fixed routes and query-string IDs; do not depend on runtime Next.js server features or build-time knowledge of uploaded IDs.
- Postgres + pgvector. Store original bounded-size PDF bytes in `bytea`, not the ephemeral app disk. Use parameterized SQL and migrations.
- Use a maintained authentication library, preferably Better Auth, with Postgres-backed sessions. Real email/password signup, login, logout, secure production cookies, and no required email provider. Disclose omitted email verification/recovery.
- Process one upload at a time using a durable Postgres job table and an in-process runner. Use checkpoints, leases, idempotency, and a cancellation/publication check. A deployment restart must not lose accepted uploads.
- Extract page-level text and layout with a maintained PDF parser. Preserve headers, rows, units, page numbers, and useful source coordinates. Test long and table-heavy PDFs early. Explicitly reject or warn about unsupported scans/layouts; never label an empty or incomplete extraction as fully indexed.
- Use Cloudflare embeddings and answer generation through a small adapter. Starting model candidates are `@cf/baai/bge-base-en-v1.5` and `@cf/meta/llama-3.3-70b-instruct-fp8-fast`; verify availability and free-plan access. Respect the embedding model's per-input token and output-dimension limits. Do not infer its per-text limit from a batch/context total.
- Combine owner-filtered/current-version vector retrieval with Postgres full-text search. For demo scale, exact vector search is acceptable and avoids unnecessary ANN tuning.
- Return structured claims with real citations, useful abstention, and conflict disclosure. Validate provenance and quoted excerpts; perform a bounded semantic-support check without claiming it guarantees correctness. Only display final answer text after validation.
- Implement explicit Replace and Delete actions. Replacement immediately removes old-version eligibility; failure does not restore stale evidence. Deletion removes files, pages, chunks, embeddings, queued work, and retained derived chat. For this MVP, clearing all of that user's conversations on replace/delete is an acceptable, disclosed simplification.
- Prevent in-flight answers from being finalized after an intervening corpus mutation. Revalidate revision and cited versions in a short final transaction.
- Build a polished document library/chat/source-viewer experience with responsive layout, accessible controls, real upload/indexing states, empty/error states, citation drawers, and informative quota errors. No decorative controls that do nothing.

## Work sequence

1. Inspect the repo, write `docs/IMPLEMENTATION_STATUS.md`, and record key decisions. Verify the dependency/runtime combination and provider API shapes.
2. Deliver a production-buildable vertical slice: Compose Postgres, migrations, auth, static frontend served by Express, upload persisted as bytes, file retrieval, and document list. Test fresh signup and unauthorized access immediately.
3. Implement parsing, table-aware page chunks, durable ingestion, embedding, retrieval, validated answers, and a usable citation viewer. Use the supplied fictional PDFs plus newly generated documents with randomized facts.
4. Implement and test replacement, deletion, in-flight races, interrupted jobs, invalid PDFs, provider failures, and cross-user isolation.
5. Polish the UI, mobile layout, loading states, error recovery, and first-run onboarding. Inspect actual rendered browser screens.
6. Supply Dockerfile, Compose, Render configuration, CI, README, architecture/trade-offs, privacy/support boundaries, test results, genuine AI-use notes, demo script, and submission checklist. Run the independent acceptance checks.

Make real commits at sensible milestones. Do not manufacture an elaborate history after the fact. Do not push remotely unless asked.

## Verification

Implement scripts for lint, typecheck, unit, integration, browser, production-build, and opt-in live-AI checks. The local acceptance path is `docker compose up --build` after copying/configuring `.env`. Include database health checks and automatic, serialized migrations. Test the production container, not only development servers.

Use `specs/06_ACCEPTANCE.md` and `fixtures/eval_cases.json`. Add tests for user A requesting user B's IDs, PDFs, citations, conversations, and jobs; table cells with similar values; replacement during generation; deletion during indexing; stale chat after mutation; and no-answer questions. Deterministic provider doubles belong only in tests. They do not establish real-model answer quality.

Do not hard-code fixture questions or answers. Include at least one generated PDF with new randomized values and one additional unfamiliar permitted PDF or a materially different generated layout. Measure results honestly and report failures, not just screenshots.

## Handling blockers and final output

Keep implementing independent work when an external prerequisite is missing. List blockers explicitly with commands or actions needed. Never print secret values. Never claim a live deployment, passing tests, or a recorded video unless actually produced and verified.

At the end provide: implementation summary, actual commands and results, real-AI test status, run instructions, deployment steps, remaining limitations, and human-only submission actions. A beautiful mock interface is not completion. A working implementation with an honest, specific list of unverified external steps is preferable to a false claim of readiness.

Start by reading the repository instructions and specs, then build.
