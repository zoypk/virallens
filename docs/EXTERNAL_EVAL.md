# External PDF evaluation

Five questions exercise the normal upload, indexing, chat, and citation APIs with two independently published, text-based PDFs. The documents are official U.S. government works. The script downloads them directly from their publishers and checks their exact byte counts and SHA-256 hashes before uploading. It also checks the pinned page counts and sizes against the app’s limits before signup. The PDF bytes are held in memory by the runner. [GovInfo public-domain policy](https://www.govinfo.gov/about/policies#copyright) · [USGS publication record](https://pubs.usgs.gov/publication/mcs2025)

## Reproduce

Run the source checks without a running app or AI calls. The command verifies the downloads and uses ViralLens’s PDF extractor to confirm the four answerable cases have their expected anchors on the specified physical pages. For E03 it checks the year headings and complete price row.

```sh
npm run test:external -- --check-sources
```

Run the five cases against a running ViralLens instance configured for real Workers AI. Use the origin configured on that instance.

```sh
LIVE_APP_ORIGIN=http://localhost:3000 RUN_EXTERNAL_EVAL=1 npm run test:external
```

```powershell
$env:LIVE_APP_ORIGIN = 'http://localhost:3000'
$env:RUN_EXTERNAL_EVAL = '1'
npm run test:external
```

The runner signs up with a fresh random login, scopes each conversation to one document, and reports each app status, claim text, physical citation pages, and result. A positive case checks for the expected phrase and units in a claim linked to an excerpt on the expected page, then verifies citation records through the citation API. An abstention must return zero claims and citations. The matchers cover the expected facts and common phrasings. Read the claims when interpreting a run.

The runner deletes its uploads, checks the file routes and conversation list, and signs out. The app retains the generated account record because it has no self-service account deletion. A changed publisher download, failed case, request error, or cleanup error produces a nonzero exit. Public-source results cover these five cases on the recorded run.

## Sources and expected results

| PDF | Layout and pagination | Publisher copy |
| --- | --- | --- |
| 36 CFR § 2.16, July 1, 2024 edition | Two-column regulation, physical page 1 is printed page 26 | [GovInfo PDF](https://www.govinfo.gov/content/pkg/CFR-2024-title36-vol1/pdf/CFR-2024-title36-vol1-sec2-16.pdf) |
| USGS *Mineral Commodity Summaries 2025* chapter on construction sand and gravel | Tables and prose, physical pages 1–2 are printed pages 152–153 | [USGS PDF](https://pubs.usgs.gov/periodicals/mcs2025/mcs2025-sand-gravel.pdf) |

| Case | Expected result | Physical page |
| --- | --- | --- |
| E01 | A slow walk when passing close to pedestrians or cyclists | 1 |
| E02 | Six feet maximum for a pet leash | 1 |
| E03 | The 2023 U.S. average unit price was 12.54 U.S. dollars per metric ton | 1 |
| E04 | Crushed stone is often substituted for natural sand and gravel | 2 |
| E05 | Abstain on Canada’s 2023 unit price. The report gives a U.S. price series and a Canadian share of U.S. imports. | — |

The hashes, full prompts, and case matchers are in [the case manifest](../scripts/external-eval-cases.ts).

## Source verification

The extractor found all four expected anchors. Before the reading-order fix, GovInfo's two columns interleaved and some prose was treated as a table. The benchmark passages now stay together in their physical page-one chunks, including the sentence that runs from the left column into the right. The USGS output stayed the same and preserved the complete years and price row, including 12.54 in the 2023 position. More complex page elements still produce warnings on GovInfo page 1 and USGS pages 1–2.

Both USGS pages were inspected for E05. The Canada reference gives an import share and the unit price table covers the United States. Source checks cover extraction and page provenance.

## Hosted Workers AI results on December 16, 2026

Render deploy `dep-dcgos1ijnfac739m86og` ran commit [`8c2f2f7`](https://github.com/zoypk/virallens/commit/8c2f2f7e672a17efea9e7e9fe598c446231fd96a) with `@cf/baai/bge-base-en-v1.5` embeddings and `@cf/meta/llama-3.3-70b-instruct-fp8-fast` generation and verification. Both uploads matched the publisher hashes in the case manifest. The runner measured chat request time from the client, excluding upload, indexing and separate citation checks.

| Case | Result | Returned claim | Cited physical page | Chat latency |
| --- | --- | --- | --- | ---: |
| E01 | Pass | The maximum pace for a horse or pack animal passing close to someone on foot or on a bicycle is a slow walk. | 1 | 4,724 ms |
| E02 | Pass | The maximum leash length is six feet. | 1 | 4,530 ms |
| E03 | Pass | The 2023 U.S. average unit price for construction sand and gravel was $12.54 per metric ton | 1 | 7,253 ms |
| E04 | Pass | Crushed stone is often substituted for natural sand and gravel, especially in more densely populated areas of the Eastern United States. | 2 | 6,491 ms |
| E05 | Pass, abstained | No claims returned | — | 2,198 ms |

All five cases passed in this run. Both PDFs produced reading-order warnings, and the four answers met their claim and citation checks. This evaluation covers two text-based public PDFs and five questions. It provides no estimate for scanned PDFs or unfamiliar layouts in general.
