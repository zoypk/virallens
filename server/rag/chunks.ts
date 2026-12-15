import { PdfError, type ExtractedPage } from "./pdf.js";
import { fitsEmbedding, targetChunkTokens } from "./tokens.js";

export interface PageChunk { page: number; ordinal: number; text: string }

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

function splitProse(text: string): string[] {
  const parts: string[] = [];
  for (const { segment } of sentences.segment(text)) {
    const sentence = segment.trim();
    if (!sentence) continue;
    if (fitsEmbedding(sentence, targetChunkTokens)) {
      parts.push(sentence);
      continue;
    }
    const from = parts.length;
    for (const word of sentence.split(/\s+/u)) {
      const previous = parts.at(-1);
      const joined = previous && `${previous} ${word}`;
      if (parts.length > from && joined && fitsEmbedding(joined, targetChunkTokens)) {
        parts[parts.length - 1] = joined;
      } else {
        if (!fitsEmbedding(word)) throw new PdfError("UNSUPPORTED_LAYOUT");
        parts.push(word);
      }
    }
  }
  const chunks: string[] = [];
  let current = "";
  let last = "";
  for (const part of parts) {
    const joined = current ? `${current} ${part}` : part;
    if (current && !fitsEmbedding(joined, targetChunkTokens)) {
      chunks.push(current);
      const overlap = `${last} ${part}`;
      current = last !== current && fitsEmbedding(last, 64) && fitsEmbedding(overlap, targetChunkTokens) ? overlap : part;
    } else current = joined;
    last = part;
  }
  if (current) chunks.push(current);
  return chunks;
}

export function buildChunks(pages: ExtractedPage[], maxChunks: number): PageChunk[] {
  const chunks: PageChunk[] = [];
  for (const page of pages) {
    let ordinal = 0;
    let prose: string[] = [];
    const push = (text: string) => {
      if (chunks.length >= maxChunks || !fitsEmbedding(text)) throw new PdfError("UNSUPPORTED_LAYOUT");
      chunks.push({ page: page.page, ordinal: ordinal++, text });
    };
    const flush = () => {
      if (prose.length) splitProse(prose.join(" ")).forEach(push);
      prose = [];
    };
    for (const block of page.layout.blocks) {
      if (block.kind === "prose") prose.push(block.text);
      else {
        flush();
        push(block.text);
      }
    }
    flush();
  }
  if (!chunks.length) throw new PdfError("NEEDS_OCR");
  return chunks;
}
