# ViralLens: Codex implementation handoff

This file preserves the original implementation handoff. For the finished app, start with the [README](README.md) and [submission checklist](docs/SUBMISSION_CHECKLIST.md).

This is a build specification and test-material pack, **not a finished application**. It is intended to be copied into a new Git repository and implemented by Codex. The supplied PDFs contain entirely fictional information.

## The agreed scope

Build a credible, submission-ready demonstration of private document chat. Optimize for the review window, not permanent free production hosting. Use TypeScript, Next.js, Tailwind CSS, Express, one Render application, one Render Postgres database, and Cloudflare Workers AI over REST. No separate frontend deployment, object storage, Redis, paid services, or always-on worker is necessary.

The proposed setup uses two provider accounts. Render advertises free Docker hosting without a credit card; verify account eligibility before relying on it. Its free database expires 30 days after creation. Cloudflare AI has a daily free allowance and some paid-only models. A no-card deployment is a goal to verify on the actual accounts, not a promise that this pack provisions accounts or guarantees access. Source links are in `reference/SOURCES.md` (checked December 15, 2026).

## How to use this pack

1. Create an empty repository and copy this pack's **contents** into its root. Leave `AGENTS.md` at the root. Initialize Git if needed. Do not overwrite an existing repository's instructions without reviewing them.
2. Open the repository in Codex. Give it the complete contents of `prompts/01_BUILD.md` as the first task.
3. Supply credentials through a local, ignored `.env` file or the hosting dashboard—not through a committed file. `templates/environment.example` specifies the proposed configuration. The implementation must generate its actual `.env.example` and keep the two consistent.
4. Let Codex implement and test in milestones. For a later session, use `prompts/02_CONTINUE.md`. Once implementation is complete, run the independent review prompt in `prompts/03_REVIEW.md`.
5. Complete the human-only items in `specs/08_SUBMISSION.md`: provider provisioning, fresh-user hosted smoke test, real AI verification, final links, and recording the demo video.

## What you need to supply

- A local Git repository, Git identity for commits, and Docker for the local verification path.
- A Cloudflare account ID and an API token with the Workers AI permissions required by the current official REST documentation.
- A Render account for the optional hosted demo. Create the free database close to submission and record the actual expiry shown by Render.
- A real application origin, for example your eventual HTTPS `onrender.com` origin. Local development uses `http://localhost:3000`.
- A fresh generated authentication secret. Never reuse the example text as a production secret.
- A repository URL and a recorded demo-video URL before submitting.

No model weights need to run on Render. Missing AI credentials must not lead to fake live answers. Tests can use an explicit test-only provider; real usage cannot silently fall back to it.

## Contents

- `AGENTS.md`: persistent coding instructions.
- `prompts/01_BUILD.md`: the implementation task.
- `prompts/02_CONTINUE.md`: resume without losing decisions or restarting.
- `prompts/03_REVIEW.md`: a fresh-session acceptance review.
- `specs/00_ASSIGNMENT.md`: the original assignment and agreed constraints.
- `specs/01_PRODUCT_AND_UI.md`: product scope and interface states.
- `specs/02_ARCHITECTURE.md`: schema, storage, processing, concurrency, lifecycle.
- `specs/03_RAG_AND_PDF.md`: extraction, retrieval, citations, grounding.
- `specs/04_SECURITY_AND_PRIVACY.md`: access control, deletion, untrusted content.
- `specs/05_API.md`: proposed HTTP contract and errors.
- `specs/06_ACCEPTANCE.md`: acceptance matrix and test strategy.
- `specs/07_RUN_AND_DEPLOY.md`: one-command local run and Render deployment.
- `specs/08_SUBMISSION.md`: README, honest AI log, demo, final handoff.
- `fixtures/`: fictional PDFs, source text, expected outcomes, and file hashes.
- `templates/`: configuration and documentation starters.
- `reference/SOURCES.md`: primary documentation used to check the approach.

The spec deliberately prioritizes core correctness over extra features. Its recommendations are design choices, not evidence that an unbuilt implementation already passes the tests.
