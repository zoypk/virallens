# Submission material and demo

## Required repository documents

Write a real `README.md` for the implemented app, not a copy of this handoff. Include purpose/screenshots, exact prerequisites, environment setup, one-command run, test commands, architecture, request/ingestion flow, document replacement/deletion semantics, supported PDF scope, provider data disclosure, hosting limits/expiry, design trade-offs, omissions, biggest risks, and actual deployment/video links when available.

Include an architecture diagram (Mermaid or simple text), `AGENTS.md`, the main prompts used, `.env.example`, migrations, lockfile, Dockerfile, Compose file, deployment configuration, CI, fixture/evaluation material, and truthful verification notes.

Recommended docs: `docs/DECISIONS.md`, `docs/AI_USAGE.md`, `docs/TEST_RESULTS.md`, `docs/IMPLEMENTATION_STATUS.md`, `docs/REVIEW_REPORT.md`, `docs/DEMO_SCRIPT.md`, and `docs/SUBMISSION_CHECKLIST.md`.

## Decisions worth defending

1. The database owns both evidence eligibility and persistence. At demo scale, bounded PDFs in `bytea` remove a storage service and simplify transactional replacement/deletion; this is not the scaling design for a large service.
2. Abstention and explicit extraction failure are preferable to invented certainty. Citations are necessary but not sufficient; semantic support still needs evaluation.
3. Replacing/deleting a document invalidates old evidence and clears retained chat history. That is a usability cost paid to avoid a stale secondary knowledge base.
4. One deployment and a durable database job table match the review scope. An always-on worker, OCR pipeline, independent blob storage, and stronger operational controls are future work.

## Honest AI-use record

Record the tools used, what they helped with, prompts/instructions, review/test process, and at least one **actual** incorrect suggestion or generated bug. Format: suggestion -> observation/test that disproved it -> correction -> regression protection -> commit/file reference.

Do not invent an anecdote to fill the requirement. Possible areas to watch are static-export routes, Express auth middleware ordering, embedding token limits, source-page numbering, and missing ownership filters. These are watch points, not claims that an AI has already made those mistakes here. If no genuine example has been observed, mark the item unfinished and continue reviewing rather than fabricating it.

## Demo script: target approximately 3–4 minutes

Timing is a suggested video length, not a promise about implementation time. Record the actual app with synthetic material and working AI credentials. Do not expose dashboards, tokens, cookies, private files, or database credentials.

**Opening (about 15 seconds):** "ViralLens turns private PDFs into evidence-linked answers. The design prioritizes current, attributable evidence over answering every question."

**Normal flow:** create a fresh account or show that signup works, upload `policy-v1.pdf`, ask "How much annual leave do full-time employees get?", show 18 days and open page 1 through its citation. Ask the India hotel-cap question and show INR 3,000 with the table on page 2.

**Honest limit:** ask "What is the CEO's personal phone number?" Show a supported no-evidence response rather than a guess. Briefly show an unreadable/scanned upload error if time permits.

**Freshness:** use Replace with `policy-v2.pdf`. Explain temporary unavailability while it is processed. Ask the same leave question and show 24 days from version 2; show that old chat was cleared.

**Privacy/deletion:** briefly show a second account has an empty/different library. Delete the policy and show that sources/answers are no longer available and retained history is cleared.

**Decision defended:** "I would rather temporarily refuse an answer than use evidence that is outdated, deleted, or unreadable. I deliberately invalidate the old version immediately and clear derived conversation history. That costs convenience, but it makes the freshness and deletion behavior understandable and testable."

Do not present failed or mocked AI behavior as a successful live demo. A short real recording is better than a staged UI backed by canned answers.

## Human-only completion checklist

- Review the code and understand the retrieval, tenant boundary, and lifecycle transaction before presenting it.
- Confirm actual no-card account provisioning and free-plan selections.
- Put secrets in ignored local files/hosting dashboard, not repository files or prompts.
- Run real-AI evaluation and an unfamiliar-document smoke test.
- Verify the app from a clean session on the final deployed origin, if submitting a URL.
- Record the actual database expiry date and disclose the local fallback.
- Confirm commit history reflects work performed; do not manufacture it.
- Replace documentation placeholders with actual repository/deployment/video links or label unavailable items.
- Record and upload the real demo video.
- Scan repository and history for secrets. If one was committed, revoke it; deleting a file is not enough.
- Submit only truthful claims of what ran and passed.

A coding agent can prepare scripts, docs, and implementation. It cannot honestly claim a human-reviewed demo, account verification, a public deployment, or a recording without actually performing and checking those actions.
