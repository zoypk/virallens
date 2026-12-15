type ExpectedAnswer =
  | { status: "abstained" }
  | { status: "answered"; page: number; fact: string; claim: RegExp; excerpt: RegExp; pageAnchor?: RegExp };

export type ExternalCase = { id: string; question: string; expected: ExpectedAnswer };

export type ExternalSource = {
  filename: string;
  url: string;
  sha256: string;
  bytes: number;
  pages: number;
  cases: readonly ExternalCase[];
};

export const sources: readonly ExternalSource[] = [
  {
    filename: "CFR-2024-title36-vol1-sec2-16.pdf",
    url: "https://www.govinfo.gov/content/pkg/CFR-2024-title36-vol1/pdf/CFR-2024-title36-vol1-sec2-16.pdf",
    sha256: "5b157ba4c1fc03e7a814e8a3933099497930f136f21790c6da71387fbd7623e8",
    bytes: 146602,
    pages: 1,
    cases: [
      {
        id: "E01",
        question: "Under § 2.16(e), what is the maximum pace for a horse or pack animal passing close to someone on foot or on a bicycle?",
        expected: { status: "answered", page: 1, fact: "A slow walk", claim: /\bslow walk(?:ing pace)?\b/i, excerpt: /\bslow walk\b/i },
      },
      {
        id: "E02",
        question: "Under § 2.15(a)(2), if a pet is restrained by a leash, what is the maximum leash length?",
        expected: { status: "answered", page: 1, fact: "Six feet", claim: /\b(?:6|six)(?:\s+|-)(?:feet|foot|ft)\b/i, excerpt: /\bsix feet\b/i },
      },
    ],
  },
  {
    filename: "mcs2025-sand-gravel.pdf",
    url: "https://pubs.usgs.gov/periodicals/mcs2025/mcs2025-sand-gravel.pdf",
    sha256: "b8e87a44a677868e1527858f1edba6da833c9f0b15d5bb45e881457408785f26",
    bytes: 693208,
    pages: 2,
    cases: [
      {
        id: "E03",
        question: "According to the Salient Statistics table, what was the 2023 U.S. average unit price for construction sand and gravel? Include the currency and unit.",
        expected: {
          status: "answered", page: 1, fact: "12.54 U.S. dollars per metric ton",
          claim: /(?:(?:\b(?:USD|US)\s*|\$\s*)12\.54(?:\s*USD)?|12\.54\s+(?:USD|(?:(?:U\.?S\.?|US)\s+)?dollars?))\s*(?:per\s+|\/\s*)(?:metric\s+tons?|tonnes?)\b/i,
          excerpt: /\b12\.54\b/,
          pageAnchor: /\b2020 2021 2022 2023 2024e\b.{0,800}Price, average unit value, dollars per metric ton 9\.95 10\.52 11\.35 12\.54 13\.90\b/i,
        },
      },
      {
        id: "E04",
        question: "What other major construction aggregate does the Substitutes section identify as often used in place of natural sand and gravel?",
        expected: { status: "answered", page: 2, fact: "Crushed stone", claim: /\bcrushed stone\b/i, excerpt: /\bcrushed stone\b/i },
      },
      {
        id: "E05",
        question: "What was the 2023 average unit price paid in Canada for construction sand and gravel?",
        expected: { status: "abstained" },
      },
    ],
  },
];
