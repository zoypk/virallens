# Primary implementation references

Checked December 15, 2026. Provider limits, library APIs, and model availability can change; verify the exact installed versions and account behavior during implementation. These references support platform facts, not a claim that the app is already built or tested.

## Coding-agent instructions

- OpenAI, custom instructions with AGENTS.md: https://developers.openai.com/codex/guides/agents-md/ (may redirect to the current official ChatGPT Learn documentation). Codex loads repository instructions; keep the root file focused and read larger specs explicitly.
- OpenAI, Codex prompting guide: https://developers.openai.com/cookbook/examples/gpt-5/codex_prompting_guide

## Hosting and persistence

- Render free services: https://render.com/docs/free — free web-service sleep/restart behavior, ephemeral filesystem, 1 GB free Postgres, and 30-day expiration.
- Render Docker hosting: https://render.com/hosting/docker — advertises no-credit-card free Docker hosting. Confirm eligibility on the actual account; the pack does not create accounts.
- Render supported Postgres extensions: https://render.com/docs/postgresql-extensions — `vector`/pgvector support.
- Render Blueprint reference: https://render.com/docs/blueprint-spec — validate current YAML fields/free-plan compatibility.
- Render web services: https://render.com/docs/web-services — bind address, PORT, and service deployment.
- PostgreSQL binary data: https://www.postgresql.org/docs/current/datatype-binary.html — `bytea` storage.
- PostgreSQL row security: https://www.postgresql.org/docs/current/ddl-rowsecurity.html — owner/bypass role caveats; RLS is not automatically effective.
- pgvector source and documentation: https://github.com/pgvector/pgvector — similarity operators, exact search, indexes, supported versions.
- node-postgres TLS: https://node-postgres.com/features/ssl — connection-string/SSL option interaction; do not disable verification casually.

## Frontend and authentication

- Next.js static exports: https://nextjs.org/docs/app/guides/static-exports — `output: 'export'` and unsupported runtime features.
- Better Auth Express: https://better-auth.com/docs/integrations/express — handler mounting and body-parser order.
- Better Auth Postgres: https://better-auth.com/docs/adapters/postgresql — adapter and schema setup.
- Node supported releases: https://nodejs.org/en/about/previous-releases — choose and pin a compatible supported LTS.

## PDF extraction

- PDF.js page API: https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib-PDFPageProxy.html — page text/content APIs.
- PDF.js source/API options: https://mozilla.github.io/pdf.js/api/draft/api.js.html — verify the installed package's version-specific extraction and safety options.

## Cloudflare AI

- REST setup: https://developers.cloudflare.com/workers-ai/get-started/rest-api/ — account ID and token workflow. Verify examples against the selected model; generic tutorials can retain older model IDs.
- Pricing/free allocation: https://developers.cloudflare.com/workers-ai/platform/pricing/ — 10,000 daily free neurons, quota behavior, paid-only model list.
- Embedding model: https://developers.cloudflare.com/workers-ai/models/bge-base-en-v1.5/ — 768 output dimensions; 512 maximum tokens per input text. A larger displayed context/batch total is not the per-text limit.
- Answer model: https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/ — model ID and request/response options.
- Model-deprecation notice: https://developers.cloudflare.com/changelog/post/2026-05-08-planned-model-deprecations/ — distinguishes discontinued models from fast variants that remain active; always check the current catalog too.
- Data use: https://developers.cloudflare.com/workers-ai/platform/data-usage/ — standard inference/no-training commitments, stateful/logging exceptions, and operational/legal qualifications. Do not overstate these as end-to-end encryption or guaranteed instant erasure.

All infrastructure choices and safeguards in this pack are proposed implementation requirements. Their actual effectiveness requires implementation and tests.
