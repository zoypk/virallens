import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { answerPrompt, answerSchema, verificationPrompt, verificationSchema } from "./prompts.js";
import { fitsEmbedding } from "./tokens.js";

export const defaultEmbeddingModel = "@cf/baai/bge-base-en-v1.5";
export const defaultChatModel = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const embeddingDimensions = 768;
export const embeddingBatchSize = 8;

export interface AnswerInput {
  question: string;
  previousQuestions: readonly string[];
  evidence: readonly { sourceId: string; text: string }[];
}

export interface VerificationInput {
  question: string;
  previousQuestions: readonly string[];
  status: "answered" | "conflict";
  claims: readonly {
    text: string;
    evidence: readonly { sourceId: string; quote: string; text: string }[];
  }[];
}

export interface AiProvider {
  readonly embeddingModel: string;
  embed(texts: readonly string[], signal?: AbortSignal): Promise<number[][]>;
  generate(input: AnswerInput): Promise<unknown>;
  verify(input: VerificationInput): Promise<unknown>;
}

export class AiError extends Error {
  constructor(
    readonly code: "AI_QUOTA_EXCEEDED" | "AI_UNAVAILABLE" | "EMBEDDING_MODEL_MISMATCH",
    readonly retryable = true,
    readonly retryAfterSeconds?: number,
  ) {
    super(code);
  }
}

interface CloudflareOptions {
  accountId?: string | undefined;
  apiToken?: string | undefined;
  embeddingModel?: string | undefined;
  chatModel?: string | undefined;
}

const envelope = z.object({
  success: z.boolean(),
  result: z.unknown().optional(),
  errors: z.array(z.object({ code: z.number() })).optional(),
});
const vector = z.array(z.number().finite()).length(embeddingDimensions).refine((values) =>
  values.some((value) => Math.fround(value) !== 0) &&
  values.every((value) => Math.abs(value) <= 1_000),
);
const embeddingResult = z.object({
  data: z.array(vector).max(embeddingBatchSize),
  shape: z.tuple([z.number().int(), z.literal(embeddingDimensions)]),
  pooling: z.literal("mean").optional(),
});
const embeddingBatch = z.array(vector).max(embeddingBatchSize);
const chatResult = z.object({ response: z.union([z.string().max(16_000), z.record(z.string(), z.unknown())]) });
const maxStructuredBytes = 18_000;

export function validatedVectors(values: unknown, expected: number): number[][] {
  const parsed = embeddingBatch.safeParse(values);
  if (!parsed.success || parsed.data.length !== expected) throw new AiError("AI_UNAVAILABLE");
  return parsed.data;
}

function retryAfter(header: string | null): number | undefined {
  if (!header) return;
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  return Number.isFinite(seconds) ? Math.max(1, Math.min(seconds, 86_400)) : undefined;
}

async function responseJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return JSON.parse(body + decoder.decode());
      bytes += next.value.length;
      if (bytes > 384_000) {
        await reader.cancel();
        throw new AiError("AI_UNAVAILABLE");
      }
      body += decoder.decode(next.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export function createCloudflareAi({ accountId, apiToken, embeddingModel = defaultEmbeddingModel,
  chatModel = defaultChatModel }: CloudflareOptions): AiProvider {
  if (embeddingModel !== defaultEmbeddingModel) {
    throw new Error(`CF_EMBEDDING_MODEL must be ${defaultEmbeddingModel}; this release only supports its tokenizer and vector format.`);
  }
  async function run(model: string, body: object, signal?: AbortSignal): Promise<unknown> {
    if (!accountId || !/^[a-f0-9]{32}$/i.test(accountId) || !apiToken ||
        !/^@[\w-]+\/[\w-]+\/[\w.-]+$/.test(model)) {
      throw new AiError("AI_UNAVAILABLE", false);
    }
    for (let attempt = 0; ; attempt += 1) {
      try {
        const timeout = AbortSignal.timeout(20_000);
        const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          redirect: "error",
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        const result = envelope.safeParse(await responseJson(response).catch(() => null));
        const codes = result.success ? result.data.errors?.map(({ code }) => code) : undefined;
        const wait = retryAfter(response.headers.get("Retry-After"));
        if (codes?.includes(3036)) throw new AiError("AI_QUOTA_EXCEEDED", true, wait ?? 3_600);
        if (!response.ok || !result.success || !result.data.success || codes?.length) {
          const transient = response.ok || response.status >= 500 || [408, 429].includes(response.status);
          throw new AiError("AI_UNAVAILABLE", transient, wait);
        }
        return result.data.result;
      } catch (error) {
        if (signal?.aborted) throw signal.reason;
        const failure = error instanceof AiError ? error : new AiError("AI_UNAVAILABLE");
        if (attempt || !failure.retryable || failure.code === "AI_QUOTA_EXCEEDED" ||
            (failure.retryAfterSeconds ?? 0) > 2) throw failure;
        await delay(failure.retryAfterSeconds ? failure.retryAfterSeconds * 1_000 : 400, undefined, { signal });
      }
    }
  }

  async function structured(prompt: string, input: object, schema: z.ZodType, maxTokens: number): Promise<unknown> {
    const content = JSON.stringify(input);
    if (Buffer.byteLength(content) > maxStructuredBytes) throw new AiError("AI_UNAVAILABLE", false);
    const raw = await run(chatModel, {
      messages: [{ role: "system", content: prompt }, { role: "user", content }],
      response_format: { type: "json_schema", json_schema: z.toJSONSchema(schema, { io: "input" }) },
      stream: false,
      temperature: 0,
      max_tokens: maxTokens,
    });
    const parsed = chatResult.safeParse(raw);
    if (!parsed.success) throw new AiError("AI_UNAVAILABLE");
    if (typeof parsed.data.response !== "string") return parsed.data.response;
    try {
      return JSON.parse(parsed.data.response);
    } catch {
      throw new AiError("AI_UNAVAILABLE");
    }
  }

  return {
    embeddingModel,
    async embed(texts, signal) {
      if (!texts.length || texts.length > embeddingBatchSize ||
          texts.some((text) => !text.trim() || !fitsEmbedding(text))) {
        throw new AiError("AI_UNAVAILABLE", false);
      }
      const result = embeddingResult.safeParse(await run(embeddingModel, { text: texts, pooling: "mean" }, signal));
      if (!result.success || result.data.shape[0] !== texts.length || result.data.data.length !== texts.length) {
        throw new AiError("AI_UNAVAILABLE");
      }
      return result.data.data;
    },
    generate: (input) => structured(answerPrompt, input, answerSchema, 1_100),
    verify: ({ question, previousQuestions, status, claims }) => {
      const evidenceById: Record<string, string> = {};
      const cited = claims.map(({ text, evidence }) => ({
        text,
        evidence: evidence.map(({ sourceId, quote, text: full }) => {
          evidenceById[sourceId] = full;
          return { sourceId, quote };
        }),
      }));
      const input = { question, status, claims: cited, evidenceById };
      const contextual = { ...input, previousQuestions };
      const review = Buffer.byteLength(JSON.stringify(contextual)) <= maxStructuredBytes ? contextual : input;
      return structured(verificationPrompt, review, verificationSchema, 160);
    },
  };
}
