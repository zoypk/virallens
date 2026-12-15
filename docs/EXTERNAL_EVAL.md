# External PDF evaluation

The expanded evaluation exercises signup, upload, indexing, chat, citations, replacement, and deletion with 23 questions over six publisher PDFs. The 298 physical pages cover regulations, tabular commodity data, a hurricane report, two editions of a technical standard, and the Spanish Constitution. Twenty questions have an expected answer and three have a plausible distractor with no evidence for the requested fact. Four questions rely on the preceding turn of the same conversation. The Spanish document is an English-question probe for an English-first app.

## Reproduce

Run the source checks without a running app or AI calls. The runner downloads directly from the publishers and checks exact sizes and SHA-256 hashes. The extractor verifies the physical pagination and expected source anchors, and the chunker verifies that at least one resulting chunk contains each answerable case’s anchor. E03 also checks the year headings and complete price row.

```sh
npm run test:external -- --check-sources
```

Run all 23 cases against a running ViralLens instance configured for real Workers AI. Use the origin configured on that instance.

```sh
LIVE_APP_ORIGIN=http://localhost:3000 RUN_EXTERNAL_EVAL=1 npm run test:external
```

```powershell
$env:LIVE_APP_ORIGIN = 'http://localhost:3000'
$env:RUN_EXTERNAL_EVAL = '1'
npm run test:external
```

Use `npm run test:external -- --cases E14 E15` with the same environment to reproduce a subset. The runner also runs the first question from the outgoing version and any prerequisites for selected follow-ups.

The runner signs up with a fresh random login, scopes each conversation to an owned document, and verifies that the authenticated PDF route returns the exact publisher bytes. It checks claim text and the citation version, physical page and literal excerpt, then resolves each citation through the citation API. An abstention must return zero claims and citations. Automated matching checks for an expected claim and plausible phrasing. Manual review checks the complete claims against their cited context, including any additional assertions.

The NIST replacement uses the real replace endpoint on the same document ID. Immediately after acceptance, the runner checks the old PDF and page routes and every prior conversation and citation. It re-asks the original password question after the newer edition is ready. Finally it deletes all uploads, checks the file routes and conversation list, and signs out. The demo retains the generated account record because it has no self-service account deletion. A changed publisher download, failed case, request error, or cleanup error produces a nonzero exit.

## Pinned sources

| PDF | Layout and pagination | Publisher copy |
| --- | --- | --- |
| 36 CFR § 2.16, July 1, 2024 edition | Two-column regulation, physical page 1 is printed page 26 | [GovInfo PDF](https://www.govinfo.gov/content/pkg/CFR-2024-title36-vol1/pdf/CFR-2024-title36-vol1-sec2-16.pdf) |
| USGS *Mineral Commodity Summaries 2025* chapter on construction sand and gravel | Tables and prose, physical pages 1–2 are printed pages 152–153 | [USGS PDF](https://pubs.usgs.gov/periodicals/mcs2025/mcs2025-sand-gravel.pdf) |
| NOAA *Hurricane Idalia* Tropical Cyclone Report | 47 pages with prose, figures, continued best-track table, and repeated ship readings | [NOAA PDF](https://www.nhc.noaa.gov/data/tcr/AL102023_Idalia.pdf) |
| NIST SP 800-63B, Revision 3 | 80 pages with normative sections and summary tables | [NIST Revision 3 PDF](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-63b.pdf) |
| NIST SP 800-63B-4, Revision 4 | 129 pages, replacement for Revision 3, includes a near-end appendix question | [NIST Revision 4 PDF](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-63B-4.pdf) |
| *Constitución Española*, consolidated copy | 39 pages in Spanish with numbered articles and nearby distractors | [BOE PDF](https://www.boe.es/buscar/pdf/1978/BOE-A-1978-31229-consolidado.pdf) |

The [case manifest](../scripts/external-eval-cases.ts) records the hashes, byte counts, exact prompts, expected facts and evidence matchers. The pinned BOE copy can change when consolidated legislation changes. The benchmark refuses changed publisher bytes until the corpus and expected evidence are revalidated.

## Original five-case evaluation

| Case | Expected result | Physical page |
| --- | --- | --- |
| E01 | A slow walk when passing close to pedestrians or cyclists | 1 |
| E02 | Six feet maximum for a pet leash | 1 |
| E03 | The 2023 U.S. average unit price was 12.54 U.S. dollars per metric ton | 1 |
| E04 | Crushed stone is often substituted for natural sand and gravel | 2 |
| E05 | Abstain on Canada’s 2023 unit price. The report gives a U.S. price series and a Canadian share of U.S. imports. | — |

The extractor found all four expected anchors. Before the reading-order fix, GovInfo's two columns interleaved and some prose was treated as a table. The benchmark passages now stay together in their physical page-one chunks, including the sentence that runs from the left column into the right. The USGS output stayed the same and preserved the complete years and price row, including 12.54 in the 2023 position. More complex page elements still produce warnings on GovInfo page 1 and USGS pages 1–2.

Both USGS pages were inspected for E05. The Canada reference gives an import share and the unit price table covers the United States. Source checks cover extraction and page provenance.

### Original hosted Workers AI run on December 16, 2026

Render deploy `dep-dcgos1ijnfac739m86og` ran commit [`8c2f2f7`](https://github.com/zoypk/virallens/commit/8c2f2f7e672a17efea9e7e9fe598c446231fd96a) with `@cf/baai/bge-base-en-v1.5` embeddings and `@cf/meta/llama-3.3-70b-instruct-fp8-fast` generation and verification. Both uploads matched the publisher hashes in the case manifest. The runner measured chat request time from the client, excluding upload, indexing and separate citation checks.

| Case | Result | Returned claim | Cited physical page | Chat latency |
| --- | --- | --- | --- | ---: |
| E01 | Pass | The maximum pace for a horse or pack animal passing close to someone on foot or on a bicycle is a slow walk. | 1 | 4,724 ms |
| E02 | Pass | The maximum leash length is six feet. | 1 | 4,530 ms |
| E03 | Pass | The 2023 U.S. average unit price for construction sand and gravel was $12.54 per metric ton | 1 | 7,253 ms |
| E04 | Pass | Crushed stone is often substituted for natural sand and gravel, especially in more densely populated areas of the Eastern United States. | 2 | 6,491 ms |
| E05 | Pass, abstained | No claims returned | — | 2,198 ms |

All five cases passed in this run. Both PDFs produced reading-order warnings, and the four answers met their claim and citation checks. This evaluation covers two text-based public PDFs and five questions. It provides no estimate for scanned PDFs or unfamiliar layouts in general.
