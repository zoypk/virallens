import { readFileSync } from "node:fs";
import { Tokenizer } from "@huggingface/tokenizers";

export const embeddingMaxTokens = 512;
export const targetChunkTokens = 380;
const asset = (name: string) => JSON.parse(readFileSync(`assets/tokenizer/${name}`, "utf8"));
const tokenizer = new Tokenizer(asset("tokenizer.json"), asset("tokenizer_config.json"));

export function embeddingTokenCount(text: string): number {
  return tokenizer.encode(text, { add_special_tokens: true }).ids.length;
}

export function fitsEmbedding(text: string, limit = embeddingMaxTokens): boolean {
  // WordPiece can map enormous unsupported strings to one token. Also bound their wire size.
  return Buffer.byteLength(text) <= 12_000 && embeddingTokenCount(text) <= limit;
}
