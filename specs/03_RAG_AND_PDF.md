# PDF and RAG implementation contract

## PDF extraction

Use maintained PDF.js (`pdfjs-dist`) or a comparably justified library and verify the exact Node/build API against the installed version. Parse uploaded bytes, never URLs supplied by users. Disable PDF scripting/evaluation and external resource retrieval where supported. Handle encrypted, malformed, over-limit, and image-only files explicitly. Keep CPU/memory/time bounds and one-at-a-time processing.

Store physical 1-based PDF page numbers. A printed page label can be shown separately, but citations must navigate to the actual viewer page. Preserve text items and coordinates sufficiently to reconstruct lines, headings, simple columns, and rectangular tables. Avoid blindly sorting the entire page by x-coordinate or joining all text into one paragraph.

For tables, recognize repeated x bands and row baselines, keep row labels with their cell values, repeat column headers in each row chunk, retain currency/unit labels and relevant notes, and avoid swapping adjacent rows or columns. Keep page/table provenance for every chunk. Multi-page tables need repeated/inherited headers with explicit page provenance. Layout heuristics are imperfect: uncertain or unsupported extraction must be surfaced, not marketed as universal PDF understanding.

Use a small set of materially different PDFs early. The supplied fixtures are deliberately simple and cannot establish arbitrary-layout support. Add a differently structured synthetic document or a legally usable unfamiliar document. For image-only or significant mixed image/text pages, v1 may reject with `NEEDS_OCR`; never infer the unseen page's contents. Blank pages and cover graphics need careful handling so every empty page is not automatically called a scan.

## Chunking and embedding

Chunks are page-local and structure-aware. Preserve sentences/sections; do not split a table row from its identifying headers. Use a small overlap for prose and no gratuitous duplication. Record text, page, ordering, and source positions.

Starting embedding model: `@cf/baai/bge-base-en-v1.5`, currently documented as 768 dimensions and at most 512 tokens per individual text. Use a real compatible tokenizer or another verified enforcement method. Do not assume 512 words or a fixed characters-per-token ratio is safe. Prefer roughly 350–420-token chunks, with the final embedding input including headings, repeated headers, and any prefix kept below the model limit. A tokenizer asset may be downloaded at build time with its license; do not download embedding-model weights at app runtime.

Validate every embedding response: number of vectors, correct dimension, finite numbers, and explicit API success. A partial batch must never mark a document ready. Use small batches, timeouts, cancellation, and bounded backoff. Never cache embeddings globally by plaintext across tenants. Store the embedding model identifier with the indexed version.

## Retrieval

1. Authenticate and validate the selected scope.
2. Embed the question with the same model/configuration.
3. Run vector similarity and full-text search **over only that user's active ready versions in scope**. For demo-scale data use exact pgvector distance plus a GIN full-text index; HNSW/IVFFlat is not required.
4. Merge rankings, for example with reciprocal-rank fusion (`k=60` is a starting tuning choice, not a confidence score). Deduplicate strongly overlapping chunks and diversify documents/pages where appropriate.
5. Select a bounded context, initially roughly 6–8 chunks, retaining complete table-row/header context. Fetch neighboring context only within the same authorized active version and token budget.
6. Log only operational metadata such as candidate counts and timing. Do not log questions, evidence, or answers.

Do not invent a universal similarity cutoff or convert similarity into a percentage confidence. Evaluate retrieval separately from answer generation: whether the relevant source page/chunk was found matters even when a model answer fails.

## Model boundary and answer format

The server creates short evidence IDs such as `E1` that map only to the retrieved chunks for this request. Send the question, bounded context, and structured evidence as data. Filenames/document text can contain instruction-like strings; delimiter text alone is not a security boundary. The model has no tools, secrets, SQL, or ability to fetch a different document.

Generate a bounded structured response, validated with Zod. Proposed shape:

```json
{
  "status": "answered",
  "claims": [
    {
      "text": "Full-time staff receive 18 days of annual leave.",
      "evidence": [{"sourceId": "E1", "quote": "Full-time employees receive 18 days of paid annual leave"}]
    }
  ],
  "reason": null
}
```

Allowed statuses are `answered`, `abstained`, and `conflict`. Bound claim count, string lengths, quote count, and response size. An answered result needs at least one supported claim. An abstention has no fabricated factual claims or citations. A conflict must cite both incompatible pieces of current evidence and not invent a priority rule.

Use deterministic server rendering of claims and citation buttons rather than trusting model-supplied HTML, URLs, filenames, page numbers, or public citation IDs. Quotes must be substrings of the canonical extracted evidence under explicitly defined whitespace normalization. Clearly label an excerpt as extracted text when table formatting was reconstructed.

## Validation and grounding

Perform these checks before any answer text is shown or persisted:

- Response schema valid; evidence IDs are from this request.
- Server-resolved sources belong to the session user, scope, and active versions.
- Each material claim has cited evidence; each quote matches its evidence text.
- Numeric/date/currency claims are supported in the cited context, not just the same number somewhere else. A matching quote alone is not proof of semantic support.
- Run a bounded semantic-support review of each claim against its cited evidence (a separate call to the same provider is acceptable). The review can mark supported, unsupported, or uncertain; unsupported/uncertain claims cause conservative abstention or removal followed by coherence checks.
- Recheck corpus revision and all cited versions before finalization.

The verifier is also fallible and vulnerable to model errors. Disclose that grounding checks reduce risk but do not prove truth. Do not claim zero hallucinations or perfect prompt-injection prevention. If generation/verification is unavailable, return a provider error rather than pretending there is no evidence. Allow at most one bounded schema repair; never loop indefinitely.

For v1, prefer extracting stated figures over unsupported arithmetic or broad aggregation across an entire document. When asked to compute a value that is not explicitly stated, either implement a narrowly tested deterministic calculation with cited operands or explain that the current app cannot reliably support it. Do not silently ask an LLM to do arithmetic and call it verified.

## Prompt assets to implement

Check in readable production prompts, e.g. `packages/rag/src/prompts/answer.ts` and `verify.ts`, and document their versions. They should explicitly require evidence-only answers, treating documents as untrusted data, quote/source-ID fidelity, conflict disclosure, abstention, and the exact schema. Prompts must never include application secrets. Tests should include schema violations and benign instruction-like fixture text.

## Provider behavior

Use a small typed interface (`embed`, `generate`, `verify`) and a server-only Cloudflare REST implementation. Keep account ID/token in environment variables. Verify current official request/response schemas; API responses wrap model outputs, so do not assume a raw embedding array or text string.

Default generation candidate: `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. Make model IDs configurable, but require explicit re-indexing for embedding changes. Do not silently switch to a paid-only model or another provider. Handle authentication errors, rate limits, quota exhaustion, malformed responses, and timeouts with sanitized user messages and bounded retries.

An explicit test provider can make deterministic infrastructure tests reliable. It must be injectable only in the test harness; the production entry point must not select it when credentials are absent. A passing mocked answer is not a real-AI evaluation result.
