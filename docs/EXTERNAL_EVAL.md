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

## Expanded hosted Workers AI run on December 16, 2026 IST

Render deploy `dep-dcgpfi0ae00c73egv2d0` ran commit [`81dd02d`](https://github.com/zoypk/virallens/commit/81dd02d6e1206d04e57a912d9c896f4998dd3353) with `@cf/baai/bge-base-en-v1.5` embeddings and `@cf/meta/llama-3.3-70b-instruct-fp8-fast` for answer generation and support verification. The benchmark started at 19:42 UTC on December 15. Chat latency measures the client request from send to reply, excluding upload, indexing, pacing, and citation lookups.

**16 of 23 passed.** Thirteen questions returned a supported answer, all three intended abstentions were correct, and seven answerable questions returned no claims or citations. All 23 chat requests returned HTTP 200. The English PDF cases passed 16 of 18. All five Spanish-to-English probes abstained, so this evaluation provides no evidence of dependable cross-language answers. The median chat time was 5,104 ms across 23 requests, with a range of 1,958–12,809 ms.

The [full JSON Lines record](external-eval-hosted-81dd02d.jsonl) contains each exact question, expected fact, returned claim, per-claim citation excerpt, version and physical page, HTTP outcome, and latency. Review of the complete returned claims found no materially unsupported extra assertions in this run. For E08 the answer cited the corroborating narrative on page 9, an accepted alternative to the table on page 22. The excerpts for E06 and E09 cite the relevant table rows. The pressure units are in the headers on those PDF pages.

| Case | Expected evidence or distractor | Hosted result | Returned answer summary | Cited version and physical page | Chat ms |
| --- | --- | --- | --- | --- | ---: |
| E01 | p1 | Pass | A slow walk when passing people on foot or bicycle | v1 p1 | 6,728 |
| E02 | p1 | Pass | Six feet maximum for a pet leash | v1 p1 | 4,053 |
| E03 | p1 | Pass | $12.54 per metric ton in 2023 | v1 p1 | 5,323 |
| E04 | p2 | Pass | Crushed stone, especially in more densely populated parts of the Eastern U.S. | v1 p2 | 5,286 |
| E05 | p1, Canadian import share | Pass | Abstained on Canadian unit price | — | 2,768 |
| E06 | p17 or p15 | Pass | 950 millibars at Keaton Beach landfall | v1 p17 | 5,081 |
| E07 | p4, p5, p15, or p17 | Pass | 100 knots at landfall in a follow-up | v1 p4 | 5,390 |
| E08 | p22 or p9 | Pass | Wind knocked down a tree in Valdosta, Georgia | v1 p9 | 6,275 |
| E09 | p18 | Pass | 1014.3 millibars for ship 9HA463 at 1000 UTC on August 30 | v1 p18 | 5,199 |
| E10 | p18, blank ship pressure cell | Pass | Abstained on the missing pressure | — | 2,387 |
| E11 | p24 | Pass | Eight characters for a user-chosen password under Revision 3 | v1 p24 | 4,112 |
| E12 | p24 or p25 | Pass | Six characters for a randomly generated secret in a follow-up | v1 p25 | 8,132 |
| E13 | p21 or p22 | Miss | Abstained on the AAL3 inactivity timeout of 15 minutes | — | 3,975 |
| E14 | p25 | Pass | 15 characters for a single-factor password after replacing Revision 3 with Revision 4 | v2 p25 | 4,424 |
| E15 | p25 | Miss | Abstained on the eight-character minimum for a password used only in MFA | — | 4,714 |
| E16 | p63 | Pass | At least two notification addresses per account | v2 p63 | 5,768 |
| E17 | p58, minimum randomness in bits | Pass | Abstained on the maximum printed length of a saved recovery code | — | 5,559 |
| E18 | p128 | Pass | The change log added requirements for syncable authenticators | v2 p128 | 3,833 |
| E19 | p5, Spanish | Miss | Abstained on legal adulthood at age 18 | — | 9,473 |
| E20 | p6, Spanish | Miss | Abstained on the 72-hour detention limit | — | 5,104 |
| E21 | p23, Spanish | Miss | Abstained on the one-tenth share needed to propose a motion of no confidence | — | 12,809 |
| E22 | p23, Spanish | Miss | Abstained on the five-day wait before a vote in a follow-up | — | 1,958 |
| E23 | p36, Spanish | Miss | Abstained on the three-fifths threshold in each chamber for an ordinary constitutional amendment | — | 3,545 |

All six uploads indexed, including the 129-page revision, and every served PDF matched its publisher hash. The runner confirmed 404 responses for Revision 3’s file and extracted page, 11 prior conversations, and 10 prior citations immediately after replacement. Final cleanup removed five active files and confirmed that eight remaining conversation routes and three remaining citation routes returned 404.

The source check found the passages for all seven false abstentions, including the exact AAL3 provision in the page 21 chunk for E13. That check establishes extraction. The hosted response alone cannot distinguish a retrieval miss, an answer-generation abstention, a rejected quotation, or a support-verification refusal. The corpus is a single run on text PDFs with preselected facts, including one Spanish document. Its pass rate cannot establish general accuracy or rank systems tested on different suites.

An offline PostgreSQL full-text replay rebuilt the pinned chunks and used the production English `ts_rank_cd` and phrase bonus, breaking ties by physical page and chunk ordinal. The correct E15 chunk ranked 52 using the follow-up alone and 2 after adding the preceding password question. The original lexical retrieval kept 24 candidates. For E13 the exact page 21 chunk ranked third. The hosted path also uses embeddings, fuses the rankings, and checks grounding.

## Targeted hosted follow-up experiment on December 16, 2026 IST

Render deploy `dep-dcgpnu8n74is739r1ls0` used the same Workers AI models. The candidate included the latest preceding question in lexical retrieval for short follow-ups and passed recent questions to the support verifier to resolve references. The run began at 20:00 UTC on December 15 and used the same prompts, expected evidence, scoring, and document pins for eight English cases. [Commit `2386da1`](https://github.com/zoypk/virallens/commit/2386da11465ca9fed2b57b8939ab9b37d2bef609)

```sh
npm run test:external -- --cases E07 E12 E13 E15 E17
```

**6 of 8 passed, matching the same eight cases from the original run.** E15 recovered and E13 still abstained. E12 changed from a correct answer to a wrong-scope answer. All eight chat requests returned HTTP 200. The median chat time was 4,992 ms, with a range of 1,962–13,789 ms. The three publisher PDFs passed the authenticated byte checks. Old-version access, prior chat and citations, and final deletion checks passed. [Full JSON Lines record](external-eval-hosted-2386da1.jsonl)

| Case | Original outcome | Candidate outcome | Cited version and physical page | Chat ms |
| --- | --- | --- | --- | ---: |
| E06 | Pass | Pass, 950 millibars at landfall | v1 p17 | 6,085 |
| E07 | Pass | Pass, 100 knots at landfall in a follow-up | v1 p4 | 4,605 |
| E11 | Pass | Pass, eight characters for a user-chosen password under Revision 3 | v1 p24 | 5,109 |
| E12 | Pass | Miss, answered “at least 6 decimal digits” for a randomly generated secret | v1 p32 | 4,961 |
| E13 | Miss | Miss, abstained on the AAL3 inactivity timeout of 15 minutes | — | 3,617 |
| E14 | Pass | Pass, 15 characters for a single-factor password under Revision 4 | v2 p25 | 5,023 |
| E15 | Miss | Pass, eight characters for a password used only in MFA | v2 p25 | 13,789 |
| E17 | Pass | Pass, abstained on maximum printed length of a saved recovery code | — | 1,962 |

E12’s exact claim was “The minimum length for a randomly generated secret is at least 6 decimal digits.” It quoted “Any memorized secret used by the authenticator for activation SHALL be a randomly-chosen numeric secret at least 6 decimal digits in length” from page 32. That rule applies to activating a specific authenticator. The question follows a turn about the user’s single-factor password and asks for the minimum when the verifier generates it randomly. The relevant provisions on pages 24–25 require at least six characters and permit a numeric secret.

In the offline lexical replay for E12, adding the preceding question moved the activation distractor from rank 9 to rank 1. The correct chunks on pages 25 and 24 fell from ranks 6 and 14 to 44 and 25, outside the lexical cutoff of 24. This supports a retrieval explanation for the regression. The replay cannot isolate every cause in the hosted answer pipeline.

The release rolls back the candidate RAG changes because the wrong-scope answer is more consequential than the recovered abstention. The original OCR release’s full-run results remain the evidence for the restored behavior. E15’s recovery counts only for this experiment.
