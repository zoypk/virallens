import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { getDocument, OPS, Util, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api.js";
import type { PageChunk } from "./chunks.js";

type PdfCode = "INVALID_PDF" | "ENCRYPTED_PDF" | "NEEDS_OCR" | "UNSUPPORTED_LAYOUT" | "PAGE_LIMIT_EXCEEDED";

export class PdfError extends Error {
  readonly code: PdfCode;

  constructor(code: PdfCode) {
    super(code);
    this.code = code;
  }
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Cell extends Box { text: string }
interface TextRun extends Cell { leadingSpace: boolean; trailingSpace: boolean; fontName: string }
type Row = { cells: Cell[]; text: string; y: number; fonts: string };
type Block =
  | { kind: "prose"; text: string; boxes: Cell[] }
  | { kind: "table"; text: string; boxes: Cell[]; headerPage: number };

export interface ExtractedPage {
  page: number;
  text: string;
  layout: { width: number; height: number; blocks: Block[] };
}

interface ExtractedPdf { pages: ExtractedPage[]; warnings: string[] }
interface ExtractionProgress { done: number; total: number; chunking?: boolean }
interface Header { label: Row; sample: Row }

const clean = (text: string) => text.replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, "").replace(/\s+/gu, " ").trim();
const round = (value: number) => Math.round(value * 10) / 10;
const textItems = (items: Array<TextItem | object>): TextItem[] =>
  items.filter((item): item is TextItem => "str" in item);

function readRows(items: TextItem[], view: number[]): { rows: Row[]; rotated: boolean } {
  let rotated = false;
  const cells = items.flatMap((item) => {
    const text = clean(item.str);
    if (!text) return [];
    const [a, b, , , x, y] = Util.transform(view, item.transform);
    if (Math.abs(b) > Math.abs(a) * 0.2 || item.dir === "ttb") rotated = true;
    const width = item.width;
    const height = Math.max(item.height, 1);
    if (![x, y, width, height].every(Number.isFinite)) throw new PdfError("UNSUPPORTED_LAYOUT");
    return [{ text, x: round(x), y: round(y), width: round(width), height: round(height),
      fontName: item.fontName, leadingSpace: /^\s/u.test(item.str), trailingSpace: /\s$/u.test(item.str) }];
  }).sort((a, b) => a.y - b.y || a.x - b.x);

  const lineRuns: { cells: TextRun[]; y: number }[] = [];
  for (const cell of cells) {
    const row = lineRuns.at(-1);
    if (row && cell.y - row.y <= Math.min(4, cell.height * 0.36)) row.cells.push(cell);
    else lineRuns.push({ cells: [cell], y: cell.y });
  }
  const rows = lineRuns.map((row) => {
    const merged: Cell[] = [];
    let trailingSpace = false;
    const fonts = new Set<string>();
    for (const { fontName, leadingSpace, trailingSpace: endsWithSpace, ...cell } of row.cells.sort((a, b) => a.x - b.x)) {
      fonts.add(fontName);
      const left = merged.at(-1);
      const gap = left ? cell.x - left.x - left.width : Infinity;
      if (left && gap <= Math.max(5, Math.min(left.height, cell.height) * 0.7)) {
        left.text += (leadingSpace || trailingSpace || gap > 0.5 ? " " : "") + cell.text;
        left.width = Math.max(left.width, round(cell.x + cell.width - left.x));
        left.height = Math.max(left.height, cell.height);
      } else {
        merged.push(cell);
      }
      trailingSpace = endsWithSpace;
    }
    return { y: row.y, cells: merged, fonts: [...fonts].sort().join(","), text: merged.map((cell) => cell.text).join(" | ") };
  });
  return { rows, rotated };
}

function aligned(a: Row, b: Row): boolean {
  return a.cells.length >= 2 && a.cells.length === b.cells.length && a.cells.every((left, i) => {
    const right = b.cells[i];
    return Math.min(Math.abs(left.x - right.x),
      Math.abs(left.x + left.width - right.x - right.width),
      Math.abs(left.x + left.width / 2 - right.x - right.width / 2)) <= 14;
  });
}

function matchingHeader(header: Row, sample: Row): boolean {
  if (header.cells.length !== sample.cells.length) return false;
  return header.cells.every((cell, i) => {
    const lower = i === 0 ? -Infinity : sample.cells[i - 1].x + sample.cells[i - 1].width;
    const upper = sample.cells[i + 1]?.x ?? Infinity;
    return cell.x + cell.width / 2 > lower - 4 && cell.x + cell.width / 2 < upper + 4;
  });
}

const numericCells = (row: Row) => row.cells.slice(1).filter((cell) => /^[-−+$(€£\d][\p{N}.,+()−%/$€£\s-]*$/u.test(cell.text)).length;
const isNote = (text: string) => /^(?:notes?|sources?|units?|all (?:amounts|figures|values))\b/i.test(text);

function readBlocks(rows: Row[], page: number, previous?: Header): { blocks: Block[]; header?: Header; ambiguous: boolean } {
  const blocks: Block[] = [];
  let header: Header | undefined;
  let ambiguous = false;
  let index = 0;
  while (index < rows.length) {
    const row = rows[index];
    const next = rows[index + 1];
    const nextAfter = rows[index + 2];
    const continuation = index <= 3 && rows.slice(0, index).some(({ text }) => /\b(?:continued|cont\.)/i.test(text));
    if (previous && index <= 3 && row.text !== previous.label.text && aligned(row, previous.sample) &&
        (continuation || numericCells(row) > 0 && numericCells(previous.label) === 0)) {
      // A citation to this page must be able to show the header that labels the row.
      throw new PdfError("UNSUPPORTED_LAYOUT");
    }
    const looksLikeTable = next && (numericCells(next) > 0 || row.fonts !== next.fonts ||
      /\b(?:table|column|header)s?\b/i.test(rows[index - 1]?.text ?? ""));
    const local = row.cells.length >= 2 && next && looksLikeTable && matchingHeader(row, next) &&
      (nextAfter && aligned(next, nextAfter) || aligned(row, next) && numericCells(next) > numericCells(row));
    const candidate = local ? next : undefined;
    if (!candidate || (candidate.cells.length === 2 && candidate.cells.every((cell) => cell.text.length > 50))) {
      const footer = index === rows.length - 1 && row.cells.length === 2 && /^page \d+\b/i.test(row.cells[1].text);
      if (row.cells.length > 1 && !footer) ambiguous = true;
      blocks.push({ kind: "prose", text: row.text, boxes: row.cells });
      index += 1;
      continue;
    }

    const before = rows.slice(Math.max(0, index - 3), index)
      .filter((above) => above.cells.length === 1)
      .map((above) => above.text).join("\n").slice(-500);
    const dataStart = index + 1;
    let end = dataStart + 1;
    while (end < rows.length && aligned(candidate, rows[end]) && rows[end].y - rows[end - 1].y <= 42) end += 1;
    const notes = rows.slice(end, end + 2).filter((below) => below.cells.length === 1 && isNote(below.text))
      .map((below) => below.text).join("\n").slice(0, 400);
    for (const data of rows.slice(dataStart, end)) {
      blocks.push({
        kind: "table",
        text: [before, row.text, data.text, notes].filter(Boolean).join("\n"),
        boxes: data.cells,
        headerPage: page,
      });
    }
    if (end >= rows.length - 2) header = { label: row, sample: candidate };
    index = end;
  }
  return { blocks, header, ambiguous };
}

async function assessGraphics(page: PDFPageProxy, width: number, height: number) {
  const operations = await page.getOperatorList();
  const stack: number[][] = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  let imageCoverage = 0;
  let hasImage = false;
  let hasDrawing = false;
  for (const [i, op] of operations.fnArray.entries()) {
    if (op === OPS.save) stack.push(matrix);
    if (op === OPS.restore) matrix = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    const args: unknown = operations.argsArray[i];
    if (op === OPS.transform && Array.isArray(args) && args.length === 6 &&
        args.every((value) => typeof value === "number")) matrix = Util.transform(matrix, args);
    if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject ||
        op === OPS.paintInlineImageXObjectGroup || op === OPS.paintImageXObjectRepeat ||
        op === OPS.paintImageMaskXObject || op === OPS.paintImageMaskXObjectGroup ||
        op === OPS.paintImageMaskXObjectRepeat) {
      hasImage = true;
      imageCoverage += Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]) / (width * height);
    }
    if (op === OPS.constructPath || op === OPS.shadingFill) hasDrawing = true;
  }
  return { hasImage, hasDrawing, imageCoverage };
}

export async function extractPdf(bytes: Uint8Array, maxPages: number,
  progress: (state: ExtractionProgress) => void = () => undefined): Promise<ExtractedPdf> {
  const loading = getDocument({
    data: Uint8Array.from(bytes),
    stopAtErrors: true,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    // PDF.js uses a silent image omission for maxImageSize; preserve detection instead.
    verbosity: 0,
  });
  try {
    const document = await loading.promise;
    if (document.numPages < 1) throw new PdfError("INVALID_PDF");
    if (document.numPages > maxPages) throw new PdfError("PAGE_LIMIT_EXCEEDED");
    const pages: ExtractedPage[] = [];
    const graphicsWarnings: number[] = [];
    const layoutWarnings: number[] = [];
    let previousHeader: Header | undefined;
    let totalText = 0;
    progress({ done: 0, total: document.numPages });
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await document.getPage(index);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      if (content.items.length > 12_000 || !Number.isFinite(viewport.width * viewport.height) ||
          viewport.width <= 0 || viewport.height <= 0) throw new PdfError("UNSUPPORTED_LAYOUT");
      const { rows, rotated } = readRows(textItems(content.items), viewport.transform);
      const pageText = rows.map((row) => row.text).join("\n");
      totalText += pageText.length;
      if (pageText.length > 80_000 || totalText > 2_000_000) throw new PdfError("UNSUPPORTED_LAYOUT");
      const graphics = await assessGraphics(page, viewport.width, viewport.height);
      const letters = (pageText.match(/[\p{L}\p{N}]/gu) ?? []).length;
      if (letters === 0 && (graphics.hasImage || graphics.hasDrawing) ||
          letters < 40 && graphics.imageCoverage >= 0.25) throw new PdfError("NEEDS_OCR");
      if (graphics.hasImage) graphicsWarnings.push(index);
      const { blocks, header, ambiguous } = readBlocks(rows, index, previousHeader);
      previousHeader = header;
      if (ambiguous || rotated || /[\uFFFD\p{Co}]/u.test(pageText)) layoutWarnings.push(index);
      pages.push({ page: index, text: pageText, layout: { width: viewport.width, height: viewport.height, blocks } });
      page.cleanup();
      progress({ done: index, total: document.numPages });
    }
    if (!pages.some(({ text }) => /[\p{L}\p{N}]/u.test(text))) throw new PdfError("NEEDS_OCR");
    const where = (indices: number[]) => indices.length <= 8 ? indices.join(", ") : `${indices.slice(0, 8).join(", ")} and ${indices.length - 8} more`;
    const warnings: string[] = [];
    if (graphicsWarnings.length) warnings.push(`Images and their contents were skipped on PDF pages ${where(graphicsWarnings)}.`);
    if (layoutWarnings.length) warnings.push(`Text order or columns may be incomplete on PDF pages ${where(layoutWarnings)}. Check the original PDF.`);
    return { pages, warnings };
  } catch (error) {
    if (error instanceof PdfError) throw error;
    if (error instanceof Error && error.name === "PasswordException") throw new PdfError("ENCRYPTED_PDF");
    throw new PdfError("INVALID_PDF");
  } finally {
    await loading.destroy();
  }
}

type WorkerMessage =
  | { kind: "progress"; state: ExtractionProgress }
  | { kind: "result"; result: ExtractedPdf & { chunks: PageChunk[] } }
  | { kind: "error"; code: PdfCode };

if (!isMainThread && parentPort) {
  const port = parentPort;
  const { bytes, maxPages, maxChunks }: { bytes: Uint8Array; maxPages: number; maxChunks: number } = workerData;
  const send = (message: WorkerMessage) => port.postMessage(message);
  void (async () => {
    try {
      const result = await extractPdf(bytes, maxPages, (state) => send({ kind: "progress", state }));
      send({ kind: "progress", state: { done: result.pages.length, total: result.pages.length, chunking: true } });
      const { buildChunks } = await import("./chunks.js");
      send({ kind: "result", result: { ...result, chunks: buildChunks(result.pages, maxChunks) } });
    } catch (error) {
      send({ kind: "error", code: error instanceof PdfError ? error.code : "UNSUPPORTED_LAYOUT" });
    }
  })();
}

export async function extractPdfInWorker(bytes: Uint8Array, maxPages: number, maxChunks: number,
  progress: (state: ExtractionProgress) => void, signal?: AbortSignal): Promise<ExtractedPdf & { chunks: PageChunk[] }> {
  signal?.throwIfAborted();
  const sourceModule = import.meta.url.endsWith(".ts");
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { bytes, maxPages, maxChunks },
    execArgv: sourceModule ? ["--import", "tsx"] : [],
    // A development-only loader needs extra heap. The production worker loads compiled JavaScript.
    resourceLimits: { maxOldGenerationSizeMb: sourceModule ? 256 : 128, stackSizeMb: 4 },
  });
  const lifetime = signal ? AbortSignal.any([signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000);
  const onAbort = () => { void worker.terminate(); };
  lifetime.addEventListener("abort", onAbort, { once: true });
  if (lifetime.aborted) onAbort();
  try {
    return await new Promise<ExtractedPdf & { chunks: PageChunk[] }>((resolve, reject) => {
      worker.on("message", (message: WorkerMessage) => {
        if (message.kind === "progress") progress(message.state);
        if (message.kind === "result") resolve(message.result);
        if (message.kind === "error") reject(new PdfError(message.code));
      });
      worker.on("error", () => reject(new PdfError("UNSUPPORTED_LAYOUT")));
      worker.on("exit", () => reject(signal?.reason ?? new PdfError("UNSUPPORTED_LAYOUT")));
    });
  } finally {
    lifetime.removeEventListener("abort", onAbort);
    await worker.terminate();
  }
}
