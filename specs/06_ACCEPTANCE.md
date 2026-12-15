# Acceptance tests and evidence

Build and run tests, not just this checklist. `fixtures/eval_cases.json` contains concrete document facts and scenarios. Its assertions are examples and must not be imported into production code. Add randomized new facts and layouts to prevent fixture-specific answers.

## Required automated checks

| ID | Behavior | Evidence required |
|---|---|---|
| A01 | Fresh signup/login/logout; bad password rejected | Browser + API tests, production build |
| A02 | User A cannot list/read/change user B's documents, files, jobs, citations, chats | Two-user integration tests with explicit foreign IDs |
| A03 | Upload is durable before 202; restart retains file and state | Compose/container restart test |
| A04 | All chunks and citations refer to real pages | Parser/unit tests + visual source check |
| A05 | Table row, column, currency and units preserved | Finance and policy fixtures, exact expected cells |
| A06 | Unknown questions abstain without invented citations | Deterministic and separately live-AI evaluation |
| A07 | Benign instruction-like text in a document is not followed | Injection fixture; no marker instruction obedience |
| A08 | Replacement removes old evidence immediately and failed update does not restore it | State-machine + retrieval + browser tests |
| A09 | Delete removes blob/pages/chunks/vectors/jobs/history and prevents downloads | SQL inspection + authenticated endpoint tests |
| A10 | Delete during ingestion cannot resurrect data | Paused-worker test with deterministic barriers |
| A11 | Replace/delete during generation prevents stale finalization | Paused-provider test and library revision check |
| A12 | Real PDF parser handles bad/encrypted/scanned files safely | Fixtures + timeouts; no false ready state |
| A13 | Job retry/restart does not duplicate chunks or publish a partial index | Unique constraints, expired leases, batch-failure tests |
| A14 | Provider auth/quota/timeout/schema errors are visible and not fake abstentions | Adapter/API tests with structured error assertions |
| A15 | Client state clears on logout/identity switch/mutation | Two browser contexts and cache checks |
| A16 | Production build exports fixed routes and Express serves deep links | Container/browser checks; no Next server dependency |
| A17 | One-command run starts app/db and runs migrations safely | Clean `docker compose up --build` |
| A18 | Secrets and content are absent from bundles/logs/commits | Static scans and logger tests |
| A19 | Unseen document values are used, not fixture answers | Randomized PDF generated at test time |
| A20 | No input exceeds embedding per-text token limit; vector shapes correct | Tokenizer/chunk/batch tests |
| A21 | Invalid or cross-origin mutations are rejected | Origin/CSRF tests against local app |
| A22 | Limits protect memory/database and preserve existing data | Upload/page/chunk/storage reservation boundary tests |
| A23 | Every answer claim has eligible evidence and verified quote | Schema/provenance/grounding tests |
| A24 | Existing unanswered/failed UI states remain usable and accessible | Browser screenshots at desktop/mobile widths |

## Test levels

**Unit:** parser helpers, table row grouping, token bounds, chunk provenance, reciprocal-rank fusion, schema validation, quote matching, revision logic, config validation, sanitized logging, and provider response parsing.

**Integration:** real Postgres with pgvector, migrations, scoped queries, auth/session behavior, persistence, quota transactions, cascading deletion, claims/source resolution, lease recovery, and finalization races. Do not substitute SQLite for these tests.

**End-to-end:** a running production-built application and two isolated browser accounts. Deterministic AI doubles may be injected by the test harness, never selected by the normal production entry point. Test a user's own upload rather than a hidden seeded knowledge base.

**Live-AI:** explicit opt-in, real Cloudflare credentials, small synthetic document set, separate result report. Check retrieval hit rate, answer factuality, per-claim citation support, appropriate abstention, conflict handling, and response latency. Do not use a single LLM judge as the only evidence. Manually inspect numeric answers and source pages.

## Suggested scripts

`pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`, `pnpm test:live`, and `pnpm verify` (all deterministic checks). Match actual implementation; do not document commands that do not exist. Live tests must not run unexpectedly in default CI or exhaust free quotas.

`pnpm test:integration` must explain how it gets its disposable database. `pnpm test:e2e` must start the expected app or document its prerequisite. `pnpm verify` should not claim to test deployment if it only runs unit tests.

## Result reporting

Write `docs/TEST_RESULTS.md` with command, environment, date, outcome (PASS/FAIL/NOT RUN), meaningful counts, and limitations. Include screenshot filenames only if they exist. Record test-provider vs live-provider results separately. Do not claim numeric quality/coverage/latency improvements without actual measurements. Fix failures rather than deleting inconvenient cases or weakening assertions.

For the final review, have a fresh browser session upload a new permitted PDF not supplied by this pack. This is an evaluator rehearsal, not a guarantee of universal PDF quality.
