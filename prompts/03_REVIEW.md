# Independent submission-readiness review

Review this repository as an evaluator, not as the author defending it. Read the assignment and acceptance spec. Inspect code, build/run the production container where possible, and use two fresh browser accounts. Use only this local application and synthetic documents for security tests; do not probe third-party systems.

First verify the core flow with a new document, then inspect the highest-risk paths: ownership filtering before retrieval; access to arbitrary document/citation/conversation IDs; stale versions; deletion of files and derived chat; parser errors; prompt-like text inside PDFs; and job/answer race conditions. Also check cookies/origin checks, secret exposure, public/static file paths, logs, and accidental test-provider use.

Use the fixture pack, but create a new synthetic PDF with changed names and numbers so the test cannot pass through memorized answers. Check table source pages visually. Separately identify deterministic infrastructure tests and real-model quality evaluations.

Run the documented commands. Report severity, affected file/function, reproducible steps limited to the local test environment, expected behavior, and observed behavior. Fix critical/high issues and add regression tests where feasible. Do not suppress failures, broaden authorization, turn off certificate validation, or convert a failed live test into a mock.

Review README setup, actual Render fields, database expiry disclosure, unsupported OCR/layout limitations, and the demo script. Verify that AI-error notes describe a genuine observed mistake and that missing hosted/video links are explicitly unfinished, not fabricated.

Produce `docs/REVIEW_REPORT.md` with evidence and a final verdict: READY, READY WITH DOCUMENTED EXTERNAL STEPS, or NOT READY. List tests not run and remaining blockers. Distinguish a verified local run from an unverified deployment.
