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

`RUN_LIVE_AI=1 npm run test:live` passed all 10 cases against the production container on Pavill over HTTPS. Eight cases returned sourced answers, one abstained on an unsupported question, and one reported a conflict. Checks included secure HTTP-only signup cookies, correct travel currencies and time bases, the finance table, page 37 of a 48-page manual, a PDF with instruction-like text, a randomized PDF, and two conflicting active policy documents. Replacement switched the leave answer from 18 to 24 days and cleared chat. Deletion removed the file route.

The first live finance question abstained because the model abbreviated an exact quote. A later run showed the model spelling an actual table newline as `<br>` or `<br/>`. The normalization requires a contiguous passage with that line break and returns the original text. The final HTTPS run returned 540 USD thousands with the page 2 citation.

A later leave query included unrelated policy details, which the verifier rejected. The app now preserves independently supported claims that directly answer the question and withholds the unsupported details. Conflicting answers still require support for every reported position.

These cases are examples from a small set of fictional English PDFs. They give no aggregate accuracy estimate for unseen PDFs.

## Reviewer experience update

The browser suite now checks the public walkthrough, downloadable sample integrity, video byte ranges, one-click sample upload into a private library, and precise highlighting on the original PDF. It also checks that a repeated quote retains the excerpt without placing a highlight on a guessed location. The upload and chat in these browser tests use the explicit test provider.

The separate public-source check found all four expected anchors on the correct physical pages in two pinned government PDFs. The parser reported possible column or reading-order issues on all three pages. [Public-document evaluation and limitations](EXTERNAL_EVAL.md)

## Document reliability update on December 16, 2026

The expanded checks passed 15 unit tests, seven PostgreSQL and pgvector integration tests, and three Chromium journeys. They cover signed currency quotes, an adjacent table after two-column prose, a scanned-page error that persists through the ingestion job, and chat notices that follow the selected scope. Tests that invoke the chat pipeline use the explicit test provider.

The pinned-source check found all four expected facts again. The two GovInfo benchmark passages now stay together in their original page-one chunks. The USGS table retained the complete year and price row.

## Hosted Workers AI on December 16, 2026

The five-question public-document run passed on Render deploy `dep-dcgos1ijnfac739m86og`. It returned four cited answers and one expected abstention, and the runner completed its deletion and sign-out checks. Chat requests took 2.2–7.3 seconds. [Per-question results](EXTERNAL_EVAL.md)

The separate `RUN_LIVE_AI=1 npm run test:live` run passed on the same deploy. Ten real model requests exercised cited answers, expected abstention, conflicting policies, a finance table, a long manual, instruction-like PDF text, and a randomized unfamiliar PDF. The lifecycle checks covered fresh signup, cross-account PDF and citation denial, immediate invalidation of old citations on replacement, and removal of files, citations and chat on deletion.

A fresh Playwright Chromium session signed up, uploaded the reviewer sample, received an 18-day leave answer from Workers AI, and opened the highlighted excerpt on page 1 of the original PDF. Deleting the sample cleared the library and conversations in the browser.
