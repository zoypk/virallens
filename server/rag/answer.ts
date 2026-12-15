import type { Pool } from "pg";
import { AiError, validatedVectors, type AiProvider, type VerificationInput } from "./ai.js";
import { answerSchema, verificationSchema } from "./prompts.js";
import { fitsEmbedding } from "./tokens.js";

interface Candidate {
  chunkId: string;
  versionId: string;
  text: string;
}
interface RankedCandidate extends Candidate { page: number }

export interface GroundedAnswer {
  status: "answered" | "conflict" | "abstained";
  claims: { text: string; sources: { chunkId: string; versionId: string; quote: string }[] }[];
}

const abstain = (): GroundedAnswer => ({ status: "abstained", claims: [] });

const currencyCodes = Intl.supportedValuesOf("currency").join("|");
const currencyPrefix = String.raw`(?:\p{Sc}\s*|(?:${currencyCodes})\s+)`;
const startsWithAmount = new RegExp(String.raw`^${currencyPrefix}?\d`, "u");
const detachedSign = new RegExp(String.raw`[(−-]\s*${currencyPrefix}?$`, "u");
const openAccountingAmount = new RegExp(String.raw`\(\s*${currencyPrefix}?[\d,.]+$`, "u");
const accountingAmount = new RegExp(String.raw`\(\s*(${currencyPrefix}?[\d,.]+)\s*\)`, "gu");
const numericToken = new RegExp(
  String.raw`(?<![\p{L}\p{N}])([-+]?)\s*${currencyPrefix}?(\d[\d,]*(?:\.\d+)?)|(?<=[\p{L}])(\d+)`, "gu",
);

function excerpt(text: string, quote: string): string | undefined {
  if (!quote.trim()) return;
  const pattern = (value: string) => value.trim().split(/\s+/u)
    .map((word) => word.replace(/[.*+?^$${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const exact = pattern(quote);
  const start = /^[\p{L}\p{N}\p{M}]/u.test(quote.trim()) ? "(?<![\\p{L}\\p{N}\\p{M}])" : "";
  const end = /[\p{L}\p{N}\p{M}]$/u.test(quote.trim()) ? "(?![\\p{L}\\p{N}\\p{M}])" : "";
  // Some model outputs spell out line breaks. Bind them to actual source line breaks.
  const lines = quote.split(/<br\s*\/?\s*>/iu);
  const normalized = lines.length > 1 && lines.every((line) => line.trim())
    ? "(?:" + exact + "|" + lines.map(pattern).join("[^\\S\\r\\n]*\\r?\\n[^\\S\\r\\n]*") + ")"
    : exact;
  const match = new RegExp(start + normalized + end, "gu");
  for (const candidate of text.matchAll(match)) {
    const [found] = candidate;
    const before = text.slice(0, candidate.index);
    const after = text.slice(candidate.index + found.length);
    if (/^\d/.test(found) && /\d[.,]$/.test(before)) continue;
    // Keep minus signs and accounting parentheses attached to quoted amounts.
    if (startsWithAmount.test(found) && detachedSign.test(before)) continue;
    if (/\d$/.test(found) && /^[.,]\d/.test(after)) continue;
    if (openAccountingAmount.test(found) && /^\s*\)/.test(after)) continue;
    return found;
  }
}

function numbers(text: string): Set<string> {
  const clean = text.replace(/−/g, "-").replace(accountingAmount, " -$1");
  const values = clean.matchAll(numericToken);
  return new Set(Array.from(values, ([, sign, plain, adjacent]) => {
    const [integer, fraction] = (plain ?? adjacent).replaceAll(",", "").split(".");
    const whole = integer.replace(/^0+(?=\d)/, "");
    const decimals = fraction?.replace(/0+$/, "");
    return `${sign === "-" ? "-" : ""}${whole}${decimals ? "." + decimals : ""}`;
  }));
}

export async function groundAnswer({ ai, question, previousQuestions, candidates }: {
  ai: AiProvider;
  question: string;
  previousQuestions: readonly string[];
  candidates: readonly Candidate[];
}): Promise<GroundedAnswer> {
  if (!candidates.length) return abstain();
  const evidence = new Map(candidates.slice(0, 8).map((candidate, i) => [`E${i + 1}`, candidate]));
  const answer = answerSchema.safeParse(await ai.generate({
    question, previousQuestions,
    evidence: Array.from(evidence, ([sourceId, { text }]) => ({ sourceId, text })),
  }));
  if (!answer.success) throw new AiError("AI_UNAVAILABLE");
  const { status, claims, reason } = answer.data;
  if (status === "abstained") {
    if (claims.length || reason !== "insufficient_evidence") throw new AiError("AI_UNAVAILABLE");
    return abstain();
  }
  if (!claims.length || reason !== null) throw new AiError("AI_UNAVAILABLE");

  const grounded: GroundedAnswer["claims"] = [];
  const review: VerificationInput["claims"][number][] = [];
  for (const claim of claims) {
    const sources: GroundedAnswer["claims"][number]["sources"] = [];
    const cited: VerificationInput["claims"][number]["evidence"][number][] = [];
    for (const { sourceId, quote } of claim.evidence) {
      const candidate = evidence.get(sourceId);
      const matched = candidate && excerpt(candidate.text, quote);
      if (!candidate || !matched) return abstain();
      sources.push({ chunkId: candidate.chunkId, versionId: candidate.versionId, quote: matched });
      cited.push({ sourceId, quote: matched, text: candidate.text });
    }
    const quotedNumbers = numbers(sources.map(({ quote }) => quote).join("\n"));
    if ([...numbers(claim.text)].some((number) => !quotedNumbers.has(number))) return abstain();
    grounded.push({ text: claim.text, sources });
    review.push({ text: claim.text, evidence: cited });
  }
  if (status === "conflict" && (claims.length < 2 ||
      new Set(grounded.flatMap(({ sources }) => sources.map(({ chunkId, quote }) => `${chunkId}:${quote}`))).size < 2)) return abstain();
  const verified = verificationSchema.safeParse(await ai.verify({ question, previousQuestions, status, claims: review }));
  if (!verified.success || verified.data.verdicts.length !== claims.length) throw new AiError("AI_UNAVAILABLE");
  if (verified.data.conflict !== (status === "conflict")) return abstain();
  if (status === "answered") {
    const supported = grounded.filter((_claim, index) => verified.data.verdicts[index] === "supported");
    return supported.length ? { status, claims: supported } : abstain();
  }
  if (verified.data.verdicts.some((result) => result !== "supported")) return abstain();
  return { status, claims: grounded };
}

export async function answerQuestion({ db, ai, ownerId, documentIds, question, previousQuestions = [] }: {
  db: Pool;
  ai: AiProvider;
  ownerId: string;
  documentIds: string[] | null;
  question: string;
  previousQuestions?: string[];
}): Promise<GroundedAnswer> {
  const scope = [ownerId, documentIds, ai.embeddingModel];
  const ready = await db.query<{ incompatible: boolean; present: boolean }>(`
    SELECT count(*) > 0 AS present, coalesce(bool_or(v.embedding_model IS DISTINCT FROM $3), false) AS incompatible
    FROM documents d
    JOIN document_versions v ON v.id = d.active_version_id AND v.owner_id = d.owner_id
      AND v.document_id = d.id AND v.version = d.current_version
    WHERE d.owner_id = $1 AND d.status = 'ready' AND ($2::uuid[] IS NULL OR d.id = ANY($2))
  `, scope);
  if (ready.rows[0].incompatible) throw new AiError("EMBEDDING_MODEL_MISMATCH", false);
  if (!ready.rows[0].present) return abstain();
  const history = previousQuestions.slice(-3).map((item) => item.slice(0, 700));
  const contextual = question.length < 100 && history.length ? `${question}\n${history.at(-1)}` : question;
  let query = fitsEmbedding(contextual) ? contextual : question;
  while (!fitsEmbedding(query)) query = query.slice(0, Math.floor(query.length * 0.8)).trimEnd();
  const [vector] = validatedVectors(await ai.embed([query]), 1);

  const { rows } = await db.query<RankedCandidate>(`
    WITH eligible AS NOT MATERIALIZED (
      SELECT c.id, c.version_id, c.page, c.text, c.search, c.embedding
      FROM chunks c
      JOIN documents d ON d.id = c.document_id AND d.owner_id = c.owner_id
        AND d.active_version_id = c.version_id
      JOIN document_versions v ON v.id = c.version_id AND v.owner_id = c.owner_id
        AND v.document_id = d.id AND v.version = d.current_version
      WHERE c.owner_id = $1 AND d.status = 'ready' AND c.embedding IS NOT NULL
        AND ($2::uuid[] IS NULL OR d.id = ANY($2)) AND v.embedding_model = $3
    ),
    terms AS (
      SELECT coalesce(string_agg(quote_literal(term), ' | '), '')::tsquery AS any_term
      FROM unnest(tsvector_to_array(to_tsvector('english', $6))) term
    ),
    semantic AS (
      SELECT id, row_number() OVER (ORDER BY embedding <=> $4::vector, id) AS position
      FROM eligible ORDER BY position LIMIT 24
    ),
    lexical AS (
      SELECT id, row_number() OVER (ORDER BY ts_rank_cd(search, terms.any_term) +
        CASE WHEN search @@ phraseto_tsquery('english', $5) THEN 1 ELSE 0 END DESC, id) AS position
      FROM eligible CROSS JOIN terms WHERE search @@ terms.any_term ORDER BY position LIMIT 24
    ),
    scores AS (
      SELECT id, sum(1.0 / (60 + position)) AS rank FROM (
        SELECT * FROM semantic UNION ALL SELECT * FROM lexical
      ) candidates GROUP BY id
    )
    SELECT e.id AS "chunkId", e.version_id AS "versionId", e.page, e.text
    FROM scores JOIN eligible e ON e.id = scores.id ORDER BY scores.rank DESC, e.id LIMIT 32
  `, [...scope, JSON.stringify(vector), question, contextual]);
  const selected: RankedCandidate[] = [];
  const texts = new Set<string>();
  const pageCounts = new Map<string, number>();
  let bytes = 0;
  for (const row of rows) {
    const key = `${row.versionId}:${row.page}`;
    const comparableText = row.text.replace(/\s+/gu, " ").trim();
    const size = Buffer.byteLength(row.text);
    if (texts.has(comparableText) || (pageCounts.get(key) ?? 0) >= 4 || bytes + size > 12_000) continue;
    selected.push(row);
    texts.add(comparableText);
    pageCounts.set(key, (pageCounts.get(key) ?? 0) + 1);
    bytes += size;
    if (selected.length === 8) break;
  }
  return groundAnswer({ ai, question, previousQuestions: history, candidates: selected });
}
