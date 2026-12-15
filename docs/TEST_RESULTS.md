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

## OCR and expanded evaluation on December 16, 2026

The stock Debian Poppler and Tesseract tools passed the OCR fixture checks in a 512 MiB container. The suite checked scan-only and mixed PDFs, an unreadable image, and an oversized embedded raster. The eight PostgreSQL integration tests passed after the OCR test was moved to its own signup to keep the normal per-account upload rate limit intact. The OCR integration uses real transcription and an explicit test provider for chat. A separate production Compose stack started with both services healthy.

Render deploy `dep-dcgpfi0ae00c73egv2d0` at `81dd02d` passed 16 of 23 public-document cases, including all three expected refusals. Seven answerable cases were refused. Five of those were on the Spanish PDF in the exploratory language probe. Independent review checked all returned claims against their citations. [Full results and exact evidence](EXTERNAL_EVAL.md)

| Hosted OCR check on `81dd02d` | Ingestion | Real-model outcome |
| --- | --- | --- |
| Fictional image-only PDF, physical page 1 | Ready in 10.0 s. OCR contained the INR 444 line. | False abstention in 3.84 s. |
| Same image in a mixed PDF, physical page 2 | Ready in 9.8 s. Native page 1 and OCR page 2 were marked correctly. | The amount question falsely abstained in 1.88 s. The native cover question answered correctly with a page 1 citation in 3.52 s. |
| Image-only excerpt of the 1883 USGS *Bulletin 1*, physical page 15 in the publisher PDF and page 1 in the upload | The corrected raster-only copy failed with `OCR_FAILED`. | No chat request ran. |

Both fictional scans contain text instructing a text-only system to report the page as unsupported. The false abstentions occurred despite the expected OCR text being present. The run did not isolate the answer stage's cause. Both synthetic PDFs preserved the original file hash, and another account received `404` for their files and pages. Deletion removed the documents, page routes, and the successful cover citation. The tested USGS upload was a raster-only copy of the published scan, SHA-256 `b5bb0eb1bcc22e162a73546af01df00f7a3339a5b60b27702420aad8601175ae`. [USGS source](https://pubs.usgs.gov/bul/0001/report.pdf)

A separate clean, image-only fictional courier notice on the same deploy indexed in 8.86 seconds. Real Workers AI answered in 3.05 seconds with “The courier pickup fee is 26 US dollars per box” and cited the exact OCR excerpt on physical page 1. The uploaded PDF's bytes matched the served original. Cross-account file, page and citation reads were denied. The owner then deleted the file and verified the old file, page, citation and conversation routes were inaccessible.

A browser attempt to refresh the full demo on `81dd02d` showed version 2 as ready and cleared the version 1 chat. The model then falsely abstained on the 24-day leave question. The existing successful real-model recording is retained. The independent NIST replacement benchmark passed its stale-route and new-version evidence checks on the same release.

A strict CPU probe used compiled production code on Pavill with 0.1 CPU and 512 MiB. The original 12-second per-page wall clock budget timed out on a clean fixture. With 20 seconds, the image-only and mixed fixtures transcribed the unchanged amount on their original pages. Total extraction took 20.2 and 19.5 seconds, and container peak memory across the probe was 128 MiB. The archive still failed on physical page 1. The per-document deadline, native CPU and memory caps, and transcription confidence thresholds were unchanged.

The candidate [`2386da1`](https://github.com/zoypk/virallens/commit/2386da11465ca9fed2b57b8939ab9b37d2bef609) passed `TEST_OCR=1 npm run test:ocr` and `TEST_OCR=1 npm run verify` on Pavill. That covered two native OCR tests, 16 unit tests, nine real-Postgres integration tests, three Chromium journeys, lint, type checking, and the production build. Compose passed again with two healthy services and OCR enabled. The deterministic checks use a test provider for chat, and the Compose startup smoke ran without AI credentials. The candidate's follow-up retrieval change was reverted after the hosted benchmark surfaced a wrong-scope cited answer. [Targeted experiment](EXTERNAL_EVAL.md)

The reverted retrieval uses the same RAG code as `81dd02d`. The updated suite passed all eight integration tests on isolated PostgreSQL and pgvector with native OCR enabled. A GitHub run on the candidate exposed a fourth signup from the same test IP exceeding Better Auth's signup limit. The OCR case now swaps the two existing test accounts to check isolation without consuming that signup. Production rate limits remain active.

The supplemental 41-second OCR clip uses real Workers AI on `2386da1`. Chromium signed up, indexed the public courier scan, showed a cited $26 answer, opened the original scanned page alongside its transcription, and deleted the document. The OCR path is retained in the final release. [OCR clip](https://virallens-l9ss.onrender.com/review/ocr-demo.mp4)
