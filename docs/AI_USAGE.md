# AI-assisted development

The assignment brief is in [specs/00_ASSIGNMENT.md](../specs/00_ASSIGNMENT.md), the build prompt is in [prompts/01_BUILD.md](../prompts/01_BUILD.md), and the repository workflow is in [AGENTS.md](../AGENTS.md). The handoff supplied the product objectives and suggested architecture. It contained fictional test PDFs and evaluation cases.

Codex used GPT-6.2 Sol for the frontend, Express API, PDF and retrieval pipeline, and acceptance harness. Each workstream took explicit ownership of its files. Independent review and executable checks are part of the handoff evidence. No fixture answer is imported by the production application.

The runtime answer and validation prompts are versioned with the RAG implementation. They constrain the output to short claims grounded in extracted text and attach evidence IDs that the server resolves.

## An incorrect dependency choice

Codex initially pinned PDF.js 5.7.284 after checking the package and runtime versions. The first `npm audit --omit=dev --audit-level=high` flagged that release under GHSA-hq66-cqwq-w95j. The implementation now pins PDF.js 6.5.438 for both extraction and the source viewer. The same production dependency audit then reported zero vulnerabilities, and CI now checks the lockfile for high-severity advisories. [Advisory](https://github.com/advisories/GHSA-hq66-cqwq-w95j) · [Dependency manifest](../package.json) · [CI checks](../.github/workflows/checks.yml)

## A live table citation that failed

For a fictional finance report, Workers AI found the right value but first elided a neighboring cell with an ellipsis. After the prompt asked for contiguous quotes, the model represented a real header-to-row newline as `<br>` or `<br/>`. The validator initially rejected those spellings. It now accepts them only when they map to an actual newline in contiguous source text. It returns the original PDF excerpt and still rejects omitted cells. A unit case checks both behaviors, and the last live run returned the finance value with a page citation. [Grounding](../server/rag/answer.ts) · [Regression test](../tests/rag.test.ts)

## A sign lost during citation matching

An independent AI review reproduced a positive currency claim from source text with a minus sign or accounting parentheses. The test used a verifier double that accepted the claim so it could exercise the deterministic quote check in isolation. The validator now keeps the sign and amount together for currency symbols and recognized uppercase currency codes. Tests cover complete signed quotes, truncated quotes, and positive claims that conflict with a signed source. This was a validator regression, separate from the live-model results. [Grounding](../server/rag/answer.ts) · [Regression tests](../tests/rag.test.ts)

## A scan rejected because of a decorative border

The first OCR confidence rule rejected the entire sample scan. The recognizer read INR 444 correctly and interpreted a full-width solid strip at the top of the page as two letters at very low confidence. A native and WASM comparison reproduced the artifact in both engines. Inspecting the reported raster region confirmed that it contained no letter shapes. The OCR path can omit that specific kind of uniform border with a warning while keeping its stricter confidence checks on numbers. [Tooling probe](TOOLING_EVALUATION.md) · [OCR tests](../tests/ocr.test.ts)
