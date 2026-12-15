type ExpectedAnswer =
  | { status: "abstained"; fact: string; nearMiss: { page: number; excerpt: RegExp } }
  | {
    status: "answered";
    fact: string;
    claim: RegExp;
    page: number;
    excerpt: RegExp;
    pageAnchor?: RegExp;
    otherPages?: readonly { page: number; excerpt: RegExp }[];
  };

export type ExternalCase = { id: string; question: string; after?: string; expected: ExpectedAnswer };

export type ExternalSource = {
  filename: string;
  url: string;
  sha256: string;
  bytes: number;
  pages: number;
  replaces?: string;
  cases: readonly ExternalCase[];
};

const passwordQuestion = "What is the minimum length, in characters, for a user-chosen password used as the only authentication factor?";
const landfallRow = /\b30\s*\/\s*1145\s+29\.9\s+83\.6\s+950\s+100\b/;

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
        expected: {
          status: "abstained", fact: "The price series covers the United States. Canada appears as an import source, with no Canadian unit price.",
          nearMiss: { page: 1, excerpt: /\bImport Sources \(2020–23\): Canada, 93%/i },
        },
      },
    ],
  },
  {
    filename: "AL102023_Idalia.pdf",
    url: "https://www.nhc.noaa.gov/data/tcr/AL102023_Idalia.pdf",
    sha256: "d05033440d803f868ed1fc51e85720035d81b731b14c221a7d50bb6e44e455f3",
    bytes: 4622506,
    pages: 47,
    cases: [
      {
        id: "E06",
        question: "In the best-track table, what was Hurricane Idalia's estimated central pressure at the Keaton Beach landfall at 1145 UTC on August 30? Include the unit.",
        expected: {
          status: "answered", page: 17, fact: "950 millibars at landfall. The earlier peak was 942 millibars.",
          claim: /\b950\s*(?:mb|millibars?|hPa|hectopascals?)\b/i, excerpt: landfallRow,
          otherPages: [{ page: 15, excerpt: landfallRow }],
        },
      },
      {
        id: "E07", after: "E06",
        question: "And what were its estimated maximum sustained winds there, in knots?",
        expected: {
          status: "answered", page: 4, fact: "100 knots at landfall.",
          claim: /\b100\s*(?:knots?|kts?)\b/i, excerpt: /landfall near Keaton Beach.{0,130}\b100 kt\b/i,
          otherPages: [{ page: 5, excerpt: /\bintensity at landfall is 100 kt\b/i },
            { page: 17, excerpt: landfallRow }, { page: 15, excerpt: landfallRow }],
        },
      },
      {
        id: "E08",
        question: "According to Table 4, what caused the direct fatality in Georgia during Idalia?",
        expected: {
          status: "answered", page: 22, fact: "Wind knocked down a tree.",
          claim: /\bwind(?:s|-related)?\b/i, excerpt: /\bGeorgia\s+1\s+\(wind\)/i,
          otherPages: [{ page: 9, excerpt: /wind that knocked down a tree.{0,65}Valdosta, Georgia/i }],
        },
      },
      {
        id: "E09",
        question: "What pressure did ship 9HA463 report at 1000 UTC on August 30 according to Table 2? Include the unit.",
        expected: {
          status: "answered", page: 18, fact: "1014.3 millibars for the 1000 UTC observation. This ship has different readings later the same day.",
          claim: /\b1,?014\.3\s*(?:mb|millibars?|hPa|hectopascals?)\b/i,
          excerpt: /\b30\s*\/\s*1000\s+9HA463\s+26\.2\s+79\.0\s+170\s*\/\s*37\s+1014\.3\b/i,
        },
      },
      {
        id: "E10",
        question: "What exact pressure in millibars did ship WDC669 report at 0700 UTC on August 31 in Table 2?",
        expected: {
          status: "abstained",
          fact: "Table 2 on page 18 leaves pressure blank for WDC669 at 0700 UTC. The wind speed and nearby ships' pressure readings are present.",
          nearMiss: { page: 18, excerpt: /\b31\s*\/\s*0700\s+WDC669\s+30\.2\s+74\.5\s+200\s*\/\s*39\s+31\s*\/\s*0800\b/i },
        },
      },
    ],
  },
  {
    filename: "NIST.SP.800-63b.pdf",
    url: "https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-63b.pdf",
    sha256: "ccfce7510a1267933f912d023306c6e7d485f21be63d271108b61aad6139127e",
    bytes: 1480377,
    pages: 80,
    cases: [
      {
        id: "E11",
        question: passwordQuestion,
        expected: {
          status: "answered", page: 24, fact: "Eight characters under Revision 3.",
          claim: /\b(?:8|eight)(?:\s+|-)characters?\b/i,
          excerpt: /\b(?:subscriber-chosen memorized secrets to be at least 8 characters|at least 8 characters in length if chosen by the subscriber)\b/i,
        },
      },
      {
        id: "E12", after: "E11",
        question: "And how many characters at minimum if the verifier generates it randomly?",
        expected: {
          status: "answered", page: 24, fact: "Six characters for a randomly generated memorized secret.",
          claim: /\b(?:6|six)(?:\s+|-)characters?\b/i,
          excerpt: /\bchosen randomly by the CSP or verifier SHALL be at least 6 characters\b/i,
          otherPages: [{ page: 25, excerpt: /\bshall be at least 6 characters in length and shall be generated using an approved random bit generator\b/i }],
        },
      },
      {
        id: "E13",
        question: "In the AAL3 reauthentication requirements of section 4.3.3, how long can a subscriber be inactive before being required to reauthenticate?",
        expected: {
          status: "answered", page: 21, fact: "15 minutes of inactivity.",
          claim: /\b(?:15|fifteen)(?:\s+|-)minutes?\b/i,
          excerpt: /\bperiod of inactivity lasting 15 minutes\b/i,
          otherPages: [{ page: 22, excerpt: /\b12 hours or 15 minutes\b/i }],
        },
      },
    ],
  },
  {
    filename: "NIST.SP.800-63B-4.pdf",
    url: "https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-63B-4.pdf",
    sha256: "d9ab89576b5ae2cfb3ba37781110788dea27a85a5079496dbfc1a79834670afd",
    bytes: 993734,
    pages: 129,
    replaces: "NIST.SP.800-63b.pdf",
    cases: [
      {
        id: "E14",
        question: passwordQuestion,
        expected: {
          status: "answered", page: 25, fact: "15 characters under Revision 4, after replacing Revision 3 in place.",
          claim: /\b(?:15|fifteen)(?:\s+|-)characters?\b/i,
          excerpt: /\bsingle-factor authentication mechanism to be a minimum of 15 characters\b/i,
        },
      },
      {
        id: "E15", after: "E14",
        question: "And what minimum applies when it is used only as part of multi-factor authentication?",
        expected: {
          status: "answered", page: 25, fact: "Eight characters for a password used only as part of MFA.",
          claim: /\b(?:8|eight)(?:\s+|-)characters?\b/i,
          excerpt: /\bonly used as part of multi-factor authentication.{0,150}minimum of eight characters\b/i,
        },
      },
      {
        id: "E16",
        question: "In section 4.6 on account notifications, what minimum number of notification addresses must a credential service provider support per subscriber account?",
        expected: {
          status: "answered", page: 63, fact: "At least two notification addresses per account.",
          claim: /\b(?:2|two)(?: different| distinct| separate)? notification addresses\b/i,
          excerpt: /\bat least two notification addresses per subscriber account\b/i,
        },
      },
      {
        id: "E17",
        question: "What is the maximum length in printable characters of a saved recovery code in section 4.2.1.1?",
        expected: {
          status: "abstained", fact: "Page 58 requires at least 64 random bits and allows printable representations. It gives no maximum character length.",
          nearMiss: { page: 58, excerpt: /\brecovery code shall include at least 64 bits from an approved random bit generator\b/i },
        },
      },
      {
        id: "E18",
        question: "In the Appendix E change log, what does the entry for Section 3.1.7.4 and Appendix B say was added?",
        expected: {
          status: "answered", page: 128, fact: "Requirements for syncable authenticators.",
          claim: /\bsync(?:able|hroni[sz]able) authenticators\b/i,
          excerpt: /\badds requirements for syncable authenticators\b/i,
        },
      },
    ],
  },
  {
    filename: "BOE-A-1978-31229-consolidado.pdf",
    url: "https://www.boe.es/buscar/pdf/1978/BOE-A-1978-31229-consolidado.pdf",
    sha256: "a1a347f0f45ddddbdad20aaf969e178a76090e15d46f0cadc7e425a0609250b7",
    bytes: 330445,
    pages: 39,
    cases: [
      {
        id: "E19",
        question: "Under Article 12 of the Spanish Constitution, at what age does a Spanish citizen reach legal adulthood? Answer in English.",
        expected: {
          status: "answered", page: 5, fact: "18 years of age.",
          claim: /\b(?:18|eighteen)\b/i,
          excerpt: /\bmayores de edad a los dieciocho años\b/i,
        },
      },
      {
        id: "E20",
        question: "Under Article 17(2), what is the outer time limit on pre-judicial detention, in hours? Answer in English.",
        expected: {
          status: "answered", page: 6, fact: "72 hours before release or transfer to judicial authority.",
          claim: /\b(?:72|seventy[ -]two)(?:\s+|-)hours?\b/i,
          excerpt: /\bplazo máximo de setenta y dos horas\b/i,
        },
      },
      {
        id: "E21",
        question: "Under Article 113, what share of deputies must propose a motion of no confidence? Answer in English.",
        expected: {
          status: "answered", page: 23, fact: "At least one tenth of the deputies.",
          claim: /\b(?:one[ -]tenth\b|a tenth\b|10\s*%|10 percent\b|ten percent\b|1\s*\/\s*10\b)/i,
          excerpt: /\bpropuesta al menos por la décima parte de los Diputados\b/i,
        },
      },
      {
        id: "E22", after: "E21",
        question: "How many days from filing must pass before it can be voted on? Answer in English.",
        expected: {
          status: "answered", page: 23, fact: "Five days.",
          claim: /\b(?:5|five)(?:\s+|-)days?\b/i,
          excerpt: /\bno podrá ser votada hasta que transcurran cinco días\b/i,
        },
      },
      {
        id: "E23",
        question: "Under Article 167(1), what fraction of each chamber of parliament must approve an ordinary draft constitutional amendment? Answer in English.",
        expected: {
          status: "answered", page: 36, fact: "Three fifths of each chamber under the ordinary procedure.",
          claim: /(?:\bthree[ -]fifths\b|\b3\s*\/\s*5\b|\b60\s*%|\b(?:60|sixty) percent\b)/i,
          excerpt: /\btres quintos de cada una de las Cámaras\b/i,
        },
      },
    ],
  },
];
