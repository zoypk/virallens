# ViralLens

ViralLens is a private workspace for asking questions about your PDFs. Answers come with page citations you can open alongside the original file. When the available text cannot support a claim, the app can abstain.

[Open the hosted app](https://virallens-l9ss.onrender.com/) · [Reviewer walkthrough and sample PDFs](https://virallens-l9ss.onrender.com/review/) · [Download the 83-second demo](docs/demo.mp4)

## Try the version change

Start with the fictional v1 policy. Ask how much annual leave full-time employees get and open the page citation for **18 days**. Ask for the hotel reimbursement cap in India to check that the answer keeps the **INR 3,000 per night** amount and its units together. Then replace the file with v2 and ask again. The two values become **24 days** and **INR 4,500 per night**, with citations to v2.

Try a question the file cannot answer, then delete the file and check the library and chat history. The guide supplies both PDFs and exact questions. It also provides an image-only scan so you can compare an OCR transcription with the original page.

## Run locally

Install Docker with Compose and get a [Cloudflare Workers AI API token](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) for your account. Copy `.env.example` to `.env` and set the two Cloudflare values and `BETTER_AUTH_SECRET`. Generate a secret with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Keep `.env` local.

```sh
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000), create an account, and upload a PDF. The bundled [fictional policy](fixtures/pdfs/policy-v1.pdf) is convenient for trying a question such as “What is the hotel reimbursement cap in India?” Signup and the library can run without an AI token. Indexing and chat require real provider credentials. The Compose image includes the OCR tools.

## What happens to an upload

```mermaid
flowchart LR
  Browser["Next.js workspace"] --> Express["Express and Better Auth"]
  Express --> DB[("Postgres and pgvector")]
  DB --> Worker["Leased PDF extraction and OCR job"]
  Worker --> DB
  Worker --> AI["Cloudflare Workers AI"]
  Express --> AI
```

Express serves the static Next.js export and API on the same origin. A session identifies the owner. Postgres stores source bytes, page text, chunks, embeddings, and chats. A leased job extracts the PDF and publishes a version only after its index is complete. Text chunks stay on one physical page, and recognized table rows repeat the column labels alongside values. The source viewer highlights the cited words when it can place a unique exact match. It also shows the extracted excerpt for layouts that cannot be mapped precisely.

When the text layer is missing on a page that appears scanned, the ingestion job renders it with Poppler and transcribes it with Tesseract English. The tools run as separate processes on the app server, one page at a time, with bounded raster size, runtime, output, and Linux child memory. The page image passes through a pipe. The original PDF stays available at its physical page, and scan citations label the transcript so readers can compare it with the image. [Poppler license](https://gitlab.freedesktop.org/poppler/poppler/-/blob/master/COPYING) · [Tesseract license](https://github.com/tesseract-ocr/tesseract/blob/main/LICENSE)

The server ranks only eligible chunks from documents owned by the signed-in user. It combines exact vector search with Postgres full-text search. The model proposes short claims and quotes from those excerpts. The server checks citation IDs and literal quotes, asks a second bounded model call to verify claim support, and rechecks the library revision and sources immediately before committing the answer.

## Decisions and trade-offs

- **Immediate version retirement.** An accepted replacement immediately removes the previous version from retrieval. A failed replacement leaves that document unavailable until it is reprocessed. The composer identifies when search is limited to ready PDFs, and other ready PDFs remain queryable. Replacing or deleting one document clears all retained chats for the account to remove stale facts.
- **PDF bytes in Postgres.** At demo scale, one database gives source data, index rows, and chat a shared transaction boundary and keeps uploads out of the app container's ephemeral disk. Larger installations would need a separate storage and retention design.
- **Bounded extraction.** Defaults are 20 MiB and 200 physical pages per PDF, ten documents and 50 MiB of PDFs per account. The text parser recognizes straightforward tables and clearly separated prose columns. Docker allows up to ten OCR pages per PDF, including documents with separate text and scan pages. A page with substantial selectable text indexes that text and warns about skipped images. The Docker loader checks embedded rasters before rendering, with limits of 12 megapixels per image and 20 megapixels of images per page. Very high-resolution scans may need downsampling. Difficult scan layouts, faint images, tables, and handwriting can fail or produce transcription errors. If indexing fails, check the indicated page, convert externally to selectable text, and replace the file. Review numbers on the original page even when the OCR confidence check passes.
- **Limited scope.** The app accepts PDFs. English is the intended language for OCR and retrieval. Shared libraries, email verification and account recovery are outside this version. Inference and hosting quotas constrain throughput. A slow or sleeping service may delay indexing.
- **Grounding remains fallible.** Real quotations and a separate support judgment reduce unsupported claims. A missed passage or mixed-up table values can still change the result. Check the original PDF before relying on an answer for a consequential decision.

## Privacy and deletion

Only the signed-in owner can access a document through the app. Source text and scan images are processed on the app server. Cloudflare receives text chunks, including OCR transcriptions, for embeddings and the question and retrieved excerpts for answer generation and verification. Use synthetic data when evaluating the service. On deletion, the app removes the PDF and its derived data from active application storage and clears retained chat. Copies already downloaded and infrastructure backups or provider retention follow their own lifecycles. [Cloudflare terms](https://www.cloudflare.com/terms/) · [Render privacy policy](https://render.com/privacy)

## Development and verification

Use Node 24 and run `npm ci`. Run `npm run lint`, `npm run typecheck`, `npm run test:unit`, and `npm run build`. Point `TEST_DATABASE_URL` at a disposable Postgres database with pgvector, then run `npx playwright install chromium` and `npm run verify`. The integration and browser suites inject an explicit test provider. For real inference, set `RUN_LIVE_AI=1` and run `npm run test:live` against the running Compose application. `LIVE_APP_ORIGIN` can override the local origin.

`npm run test:ocr` exercises the real Poppler and Tesseract binaries without calling Workers AI. With those tools installed, set `TEST_OCR=1` for the integration suite to verify OCR citations through storage, replacement, and deletion. The OCR and evaluation package trade-offs are recorded with their measurements. [Tooling evaluation](docs/TOOLING_EVALUATION.md)

The expanded hosted Workers AI benchmark uses 23 questions across six pinned public PDFs from GovInfo, USGS, NOAA, NIST, and Spain’s official gazette. It includes long reports, tables, follow-ups, expected refusals, and a NIST revision replacement. The first expanded run passed 16 of 18 English cases and none of the five exploratory Spanish cases. Use `npm run test:external -- --check-sources` to verify publisher hashes and the expected evidence in extracted chunks. [Per-question results and reproduction steps](docs/EXTERNAL_EVAL.md)

The [Render Blueprint](render.yaml) describes a Free Docker service and Free Postgres in the same region. The current hosted database expires January 14, 2027. The local Compose command remains available after that date. For a new deployment, set the Cloudflare values in Render and use the generated authentication secret, internal database connection, and service HTTPS origin.

For a private HTTPS reverse proxy, set `APP_ORIGIN` to the origin people open. Keep the Compose listener on loopback. Set `TRUST_PROXY_HOPS=1` only when every request reaches Express through exactly one trusted proxy.

[AI development notes](docs/AI_USAGE.md) · [Demo outline](docs/DEMO_SCRIPT.md) · [Test results](docs/TEST_RESULTS.md) · [Submission checklist](docs/SUBMISSION_CHECKLIST.md)
