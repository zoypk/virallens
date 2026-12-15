# Verification on December 15, 2026

| Check | Result |
| --- | --- |
| `npm run lint` and `npm run typecheck` | Passed on Node 24.16.0. |
| `npm run test:unit` | 11 passed. Includes PDF page provenance, a 48-page manual, adjacent table cells and signs, unreadable PDFs, tokenizer limits, claim selection, and provider envelopes. |
| `npm run test:integration` | 7 passed against PostgreSQL 17 and pgvector. Includes two-account isolation, revision races, expired lease recovery, persistence, idempotency, and quotas. |
| `npm run test:e2e` | 1 Chromium journey passed against Express and the static production export. It covers signup, upload, citations and byte-identical downloads, tenant isolation, replacement, deletion, session changes, and the mobile OCR error. |
| `npm run build` and `docker compose up -d --build --wait` | Passed. Pavill ran the resulting Express image with both containers healthy. |
| `npm audit --audit-level=high` | Zero known advisories reported for the checked lockfile. |
| `render blueprints validate render.yaml` | Blueprint valid. A Render deployment was outside this run. |

The integration and Chromium suites use an explicit test provider for reproducibility. The browser journey uses an unfamiliar, randomly generated two-page PDF and verifies physical page links and actual file bytes.

## Live model observations

Real Cloudflare Workers AI returned the policy leave amounts in both versions, the India hotel and UK meal table values with units, and an abstention for a missing phone number. The test also checked that replacement cleared history and deletion removed the file route. The first live finance question abstained because the model abbreviated an exact quote. A second diagnostic showed the model spelling an actual table newline `<br>`. The resulting narrow normalization preserves the canonical text. A separate live finance probe then returned a verified 540 USD thousands.

A later leave query included unrelated policy details, which the verifier rejected. The app now preserves independently supported claims that directly answer the question and withholds the unsupported details. Conflicting answers still require support for every reported position.

These cases are examples from a small set of fictional English PDFs. They give no aggregate accuracy estimate for unseen PDFs.
