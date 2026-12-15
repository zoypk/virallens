# Demo outline

Use the fictional policy PDFs in `fixtures/pdfs` and a fresh account. Keep the provider credentials, account settings, and any real documents off screen.

1. Sign up, upload `policy-v1.pdf`, and wait for it to finish indexing. Ask how many annual leave days full-time staff receive. Open the citation and show the source page.
2. Ask for the hotel cap in a specific city, then show the relevant table row. Ask for a fact the policy does not contain and show the abstention.
3. Replace the PDF with `policy-v2.pdf`. Show the history reset, then ask the leave question again once version 2 is ready. Delete the PDF and show the empty library.
4. Upload `public/samples/depot-dispatch-scan.pdf`. Ask for the courier pickup fee per box, open its page 1 citation, and compare the OCR transcript with the printed amount of 26 US dollars per box. Delete the sample scan when finished.
5. Defend the freshness decision. “Once a replacement is accepted, the old version stops being evidence immediately. That means a failed update can temporarily leave you without an answer, and clearing affected history costs some continuity. For a policy or contract, I would defend that trade because the application should never quietly keep using superseded terms.”

For a mixed-document check, upload `mixed-text-image.pdf`. The library should identify physical page 2 as transcribed by OCR. Its native first page still uses ordinary PDF extraction. In an all-documents conversation, an indexing notice explains that other ready PDFs are the ones searched.

Label any test-provider footage explicitly. Live quality is established separately with actual provider calls.

To capture just the scan workflow, set `LIVE_APP_ORIGIN` to the verified deployment and run `node --import tsx scripts/record-demo.ts --ocr-only`. A successful check writes browser footage and captions to the printed `work/demo/run-*` directory.
