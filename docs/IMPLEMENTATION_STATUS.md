# Implementation status

- [x] Preserve the brief and fictional fixtures in a dedicated repository.
- [x] Choose a single Express deployment, static Next.js export, PostgreSQL with pgvector, and Cloudflare Workers AI.
- [x] Verify the application, production container, and durable document lifecycle.
- [x] Record acceptance results and capture a short demonstration.
- [x] Verify bounded English OCR on image-only and mixed PDFs in the production container and on Render. Record scan and answer failures separately.
- [x] Run the expanded public-document suite against real hosted inference and record every outcome.

Design priority is current, page-linked evidence. PDF bytes and derived rows share a transaction boundary so a replacement or deletion can remove all old evidence and retained chat together. Model calls run outside the transaction. The final write checks that the library revision and eligible evidence still match.
