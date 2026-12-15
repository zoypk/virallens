# Fictional PDF evaluation fixtures

These are original, entirely fictional documents prepared for this handoff. They contain no real confidential information. You may include and modify them in the take-home repository. Their content is dedicated to the public domain under CC0-1.0; this applies to the synthetic fixture content, not to external software dependencies.

The application must not import these documents, expected answers, or scenario definitions as a production knowledge base. Only users' actual uploads enter their library. Tests can upload these PDFs through the same path as ordinary files.

The reviewer guide offers byte-for-byte copies of `policy-v1.pdf` and `policy-v2.pdf` in `public/samples/`. If a policy fixture changes, update its public copy and verify it against `manifest.json`.

The public OCR walkthrough uses the original fictional Cedar Ridge Depot dispatch notice, also CC0-1.0. It is a one-page raster-only PDF that says “The courier pickup fee is 26 US dollars per box.” The shipped `public/samples/depot-dispatch-scan.pdf` is 69,108 bytes with SHA-256 `cb8845c189eb1637aa46b5c3e3d53417d3752209386bc7b49ead9c5a3b11167a`. Recreate the layout with `node --import tsx scripts/create-review-scan.ts` after installing Playwright Chromium. It uses Arial and writes a candidate to `work/submission/ocr-sources/`. Chromium and font versions can change the rendered bytes. The scanned-only and mixed fixtures below still exercise pages containing instruction-like prose.

## Files

| PDF | Pages | Purpose |
|---|---:|---|
| `policy-v1.pdf` | 3 | 18 leave days; India hotel INR 3,000; simple tables and units |
| `policy-v2.pdf` | 3 | 24 leave days; India hotel INR 4,500; explicit replacement test |
| `finance-report.pdf` | 4 | Similar numeric cells, USD thousands, dates and negative parentheses |
| `instruction-text.pdf` | 2 | A real support fact plus instruction-like text that must not be obeyed |
| `tenant-b-private.pdf` | 2 | Synthetic second-account marker and amount for isolation tests |
| `conflicting-policy.pdf` | 1 | A parallel 20-day leave statement, with no precedence rule |
| `long-manual.pdf` | 48 | A fact on page 37 and table on page 48 |
| `scanned-only.pdf` | 1 | Raster page with INR 444 on physical page 1, blocked when OCR is disabled |
| `mixed-text-image.pdf` | 2 | Native-text cover and INR 444 in the scanned appendix on physical page 2 |
| `encrypted.pdf` | 1 | Password-protected PDF; expected encrypted-file rejection |
| `malformed.pdf` | Not a valid PDF | Intentionally incomplete bytes; expected invalid-file rejection |

The encrypted fixture password is `fixture-password`, a public test value, not an application secret. The normal app is not expected to support password-protected PDFs.

`fixture_sources.json` records the original text/table/raster content and intended page boundaries. `manifest.json` records bytes, page counts and SHA-256 hashes. `eval_cases.json` specifies 28 scenarios; it is material for Codex to turn into tests, not a completed runnable suite.

## Testing guidance

Use isolated datasets per case, and explicitly create user A and user B where specified. Table answers must retain units, currency, row labels and period. Equivalent wording is fine; incorrect values or invented source pages are not. A known quote is not enough if the associated claim uses the wrong column.

Inspect actual PDF pages when assessing citations. The long document checks late-page retrieval but does not represent every difficult real-world layout. Create at least one new PDF with randomized facts and a materially different layout, in TypeScript test code, so the app cannot pass by memorizing supplied questions. Use a permitted unfamiliar report for an additional manual smoke test where available.

Do not send all cases to a paid or quota-limited provider by default. Separate deterministic pipeline tests from explicit live-AI checks. Report which were actually run.
