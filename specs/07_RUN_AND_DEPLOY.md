# Running and deployment requirements

The architecture is fixed; the exact package versions and Render schema fields must be checked during implementation. Official references are in `reference/SOURCES.md`. Do not copy deprecated configuration blindly.

## Local one-command path

After the explicit prerequisite of copying `.env.example` to `.env` and supplying real AI credentials and a generated auth secret, the command must be:

```sh
docker compose up --build
```

It starts an app container and a Postgres+pgvector container with a named local volume. Use an available pinned compatible image, for example a verified `pgvector/pgvector:pg17` tag or supported alternative. The app waits for DB readiness, acquires a migration lock, applies checked-in migrations, and starts serving on port 3000. No manual SQL edits or hidden preseeded account.

A missing AI key can allow auth/library UI to start with a visible configuration warning, but upload/chat needing inference must return a truthful setup error. It must never create plausible-looking fake answers. CI uses explicit dependency injection for tests rather than a silent production fallback.

Use a multi-stage Dockerfile: install locked dependencies, build shared packages/API, export Next.js, and copy only required runtime artifacts to a non-root runtime image. Avoid build-time secrets. The same production artifact should be exercised locally and on Render. Never run `next dev` in the deployed container.

## Static Next.js details

Set `output: 'export'`; use fixed routes such as `/`, `/login`, `/signup`, `/app`, and `/privacy`. IDs live in query parameters, not runtime-only dynamic route segments. Use client-side session/data requests. Account for Suspense boundaries where the selected Next version requires them. Avoid server actions, runtime cookies APIs, server API routes, or image optimization requiring a Next server.

Express owns `/api/*`, health routes, and static export serving. Use route handling compatible with the installed Express major version. Set immutable caching for hashed frontend assets, but no-store for private responses and appropriate revalidation for the app shell. Serving HTML must not accidentally swallow API 404s or expose private files.

## Render demo

Create one Docker web service on Free and one Free Postgres database in the same region. Explicitly select Free; do not let a Blueprint create paid instances by omission. Verify the account can provision them without payment. Never add a payment method or upgrade automatically.

Create the hosted database near the submission date: Render documents a 30-day free lifetime and 1 GB storage. Record the actual creation and expiry dates in the README. This is not an indefinite hosting solution. Keep the local Compose route runnable after the hosted demo expires.

Use Render's private/internal connection URL for the app when available and configure TLS according to the chosen connection path and current Render guidance. Keep external TLS certificate verification intact. Match a supported Postgres version and enable `vector` through checked-in migrations. Use a small pool, for example 5 connections, and a startup migration lock. No paid pre-deploy worker is necessary.

The server listens on `0.0.0.0` and `process.env.PORT`. Health checking must not invoke AI. Set origin/auth configuration to the actual HTTPS service URL, not localhost. Verify secure session cookies through Render's proxy.

Provide a validated `render.yaml` when supported by the current free plans, plus dashboard instructions as a fallback. Avoid unsupported free-plan pre-deploy commands, persistent disks, additional paid workers, or runtime files that must survive redeploys.

Expected runtime environment names (implementation may refine them consistently):

```text
NODE_ENV
PORT
APP_ORIGIN
DATABASE_URL
BETTER_AUTH_SECRET
BETTER_AUTH_URL
CLOUDFLARE_ACCOUNT_ID
CLOUDFLARE_API_TOKEN
CF_EMBEDDING_MODEL
CF_CHAT_MODEL
MAX_UPLOAD_BYTES
MAX_PDF_PAGES
MAX_DOCUMENTS_PER_USER
MAX_BYTES_PER_USER
MAX_CHUNKS_PER_DOCUMENT
MAX_DATABASE_BYTES
JOB_CONCURRENCY
```

Do not put a runtime secret under `NEXT_PUBLIC_*`. The browser can use relative API URLs, so no Cloudflare token or database address belongs in the frontend bundle.

## Cloudflare setup

Only a Cloudflare account ID and Workers AI API token are required by this design; no deployed Worker, R2, KV, D1, Vectorize, custom domain, or paid gateway. Use the current official REST token workflow and permissions.

Start with the verified model candidates in the RAG spec. Run a tiny embedding/generation check on the actual free account before relying on it. If a model is unavailable, select another free-compatible model only after checking capability and documenting the change. Do not infer that all catalog models are free. Preserve matching embedding dimensions/schema and re-index when needed.

Respect daily quota and rate-limit errors. No indefinite retries or automatic paid fallback. Do not enable content logging in an AI gateway.

## Hosted smoke test

From a clean browser: signup, upload, indexed ready state, cited question, PDF source page, unknown-question abstention, replace, changed answer, delete, absence of content. Then log in as another account and verify isolation. Restart/redeploy the app and confirm database-backed persistence. Record cold-start behavior and actual live-AI results without inventing timing numbers.

## No-card fallback

If provider signup requires unavailable verification, do not switch to a paid plan or claim it worked. Preserve the same architecture locally with Docker Compose; the assignment accepts a runnable command. A hosted URL is optional, but live AI still requires an account/token. Report the specific external prerequisite rather than hiding it.
