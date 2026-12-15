import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { getDocument, OPS, Util, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextItem } from "pdfjs-dist/types/src/display/api.js";
import type { PageChunk } from "./chunks.js";
import { maxImagePixels, maxOcrMs, oversizedImagePage, recognizePage, type OcrFailure, type OcrResult, type OcrText } from "./ocr.js";

type PdfCode = "INVALID_PDF" | "ENCRYPTED_PDF" | "NEEDS_OCR" | "UNSUPPORTED_LAYOUT" | "PAGE_LIMIT_EXCEEDED"
  | "IMAGE_LIMIT_EXCEEDED" | "OCR_PAGE_LIMIT" | OcrFailure;

export class PdfError extends Error {
  readonly code: PdfCode;
  readonly page?: number;

  constructor(code: PdfCode, page?: number) {
    super(code);
    this.code = code;
    this.page = page;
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
  layout: { width: number; height: number; blocks: Block[]; ocr?: true };
}

interface ExtractedPdf { pages: ExtractedPage[]; warnings: string[] }
interface ExtractionProgress { done: number; total: number; chunking?: boolean }
interface Header { label: Row; sample: Row }
interface ColumnRegion { start: number; end: number; lines: Cell[] }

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

const numeric = (text: string) => /^[-−+$(€£\d][\p{N}.,+()−%/$€£\s-]*$/u.test(text);
const numericCells = (row: Row) => row.cells.slice(1).filter((cell) => numeric(cell.text)).length;
const isNote = (text: string) => /^(?:notes?|sources?|units?|all (?:amounts|figures|values))\b/i.test(text);

function tableEnd(rows: Row[], first: number, columns?: Map<number, ColumnRegion>): number {
  let end = first + 1;
  while (end < rows.length && !columns?.has(end) && aligned(rows[first], rows[end]) && rows[end].y - rows[end - 1].y <= 42) end += 1;
  return end;
}

function mergeColumn(cells: Cell[]): Cell | undefined {
  const first = cells[0];
  if (cells.length <= 1) return first;
  if (cells.some((cell, i) => i > 0 &&
      cell.x - cells[i - 1].x - cells[i - 1].width > Math.max(10, cell.height * 1.4))) return undefined;
  const last = cells[cells.length - 1];
  return { ...first, width: round(last.x + last.width - first.x), text: cells.map(({ text }) => text).join(" ") };
}

function wraps(lines: Cell[]): boolean {
  const left = Math.min(...lines.map(({ x }) => x));
  const right = Math.max(...lines.map(({ x, width }) => x + width));
  let continuations = 0;
  for (let i = 1; i < lines.length; i += 1) {
    const prior = lines[i - 1];
    const line = lines[i];
    if (prior.width >= Math.max(8 * prior.height, 0.8 * (right - left)) && prior.text.split(" ").length >= 4 &&
        !/[.!?;:]$/u.test(prior.text) && /^\p{Ll}/u.test(line.text) && line.x - left <= line.height &&
        line.y - prior.y <= prior.height * 1.6) continuations += 1;
    if (continuations >= 2) return true;
  }
  return false;
}

function findColumns(rows: Row[], pageWidth: number, previous?: Header): Map<number, ColumnRegion> {
  const candidates = new Map<number, ColumnRegion>();
  const tableRows = new Uint8Array(rows.length);
  for (let i = 0; i + 1 < rows.length; i += 1) {
    if (tableRows[i]) continue;
    const row = rows[i];
    const sample = rows[i + 1];
    const caption = rows[i - 1];
    const numericCount = numericCells(sample);
    if (row.cells.length >= 2 && (numericCount || caption?.cells.length === 1 && /^table\b/iu.test(caption.text)) &&
        matchingHeader(row, sample) && (rows[i + 2] && aligned(sample, rows[i + 2]) ||
          aligned(row, sample) && numericCount > numericCells(row))) {
      tableRows.fill(1, i, tableEnd(rows, i + 1));
    }
  }
  // shortcut: sample plausible gutters on a bounded grid, revisit for narrow or asymmetric layouts.
  for (let step = 16; step <= 64; step += 1) {
    const gutter = pageWidth * step / 80;
    let start = 0;
    let left: Cell[] = [];
    let right: Cell[] = [];
    const finish = (end: number) => {
      if (left.length >= 4 && right.length >= 4 && end > (candidates.get(start)?.end ?? start) &&
          Math.min(left[left.length - 1].y, right[right.length - 1].y) - Math.max(left[0].y, right[0].y) >=
            3 * Math.min(left[0].height, right[0].height) && wraps(left) && wraps(right)) {
        candidates.set(start, { start, end, lines: [...left, ...right] });
      }
      start = end;
      left = [];
      right = [];
    };
    for (const [i, row] of rows.entries()) {
      if (i > start && row.y - rows[i - 1].y >= Math.max(16, rows[i - 1].cells[0].height * 2)) finish(i);
      const inLeft: Cell[] = [];
      const inRight: Cell[] = [];
      for (const cell of row.cells) {
        if (cell.x + cell.width <= gutter - 2) inLeft.push(cell);
        else if (cell.x >= gutter + 2) inRight.push(cell);
      }
      const a = mergeColumn(inLeft);
      const b = mergeColumn(inRight);
      if (tableRows[i] || inLeft.length + inRight.length !== row.cells.length || (inLeft.length && !a) || (inRight.length && !b) ||
          (a && numeric(a.text)) || (b && numeric(b.text)) || (i <= 3 && previous && aligned(row, previous.sample))) {
        finish(i);
        start = i + 1;
        continue;
      }
      if (a) left.push(a);
      if (b) right.push(b);
    }
    finish(rows.length);
  }

  const regions = new Map<number, ColumnRegion>();
  const used = new Uint8Array(rows.length);
  for (const region of [...candidates.values()].sort((a, b) => (b.end - b.start) - (a.end - a.start))) {
    if (used.subarray(region.start, region.end).includes(1)) continue;
    used.fill(1, region.start, region.end);
    regions.set(region.start, region);
  }
  return regions;
}

function readBlocks(rows: Row[], page: number, columns: Map<number, ColumnRegion>, previous?: Header) {
  const blocks: Block[] = [];
  const textRows: string[] = [];
  let header: Header | undefined;
  let ambiguous = false;
  let index = 0;
  while (index < rows.length) {
    const region = columns.get(index);
    if (region) {
      for (const line of region.lines) {
        blocks.push({ kind: "prose", text: line.text, boxes: [line] });
        textRows.push(line.text);
      }
      index = region.end;
      continue;
    }
    const row = rows[index];
    const next = columns.has(index + 1) ? undefined : rows[index + 1];
    const nextAfter = columns.has(index + 2) ? undefined : rows[index + 2];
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
      textRows.push(row.text);
      index += 1;
      continue;
    }

    const before = rows.slice(Math.max(0, index - 3), index)
      .filter((above) => above.cells.length === 1)
      .map((above) => above.text).join("\n").slice(-500);
    const dataStart = index + 1;
    const end = tableEnd(rows, dataStart, columns);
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
    for (let i = index; i < end; i += 1) textRows.push(rows[i].text);
    index = end;
  }
  return { blocks, header, ambiguous, text: textRows.join("\n") };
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
  progress: (state: ExtractionProgress) => void = () => undefined,
  { readScan, checkImages }: { readScan?: (page: number) => Promise<OcrText>; checkImages?: () => Promise<void> } = {}): Promise<ExtractedPdf> {
  const loading = getDocument({
    data: Uint8Array.from(bytes),
    stopAtErrors: true,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    // PDF.js refuses to decode oversized images, but may still return a partial operator list.
    maxImageSize: maxImagePixels,
    verbosity: 0,
  });
  try {
    const document = await loading.promise;
    if (document.numPages < 1) throw new PdfError("INVALID_PDF");
    if (document.numPages > maxPages) throw new PdfError("PAGE_LIMIT_EXCEEDED");
    const pages: ExtractedPage[] = [];
    const graphicsWarnings: number[] = [];
    const layoutWarnings: number[] = [];
    const ocrPages: number[] = [];
    const ocrBorders: number[] = [];
    let previousHeader: Header | undefined;
    let totalText = 0;
    progress({ done: 0, total: document.numPages });
    await checkImages?.();
    for (let index = 1; index <= document.numPages; index += 1) {
      const page = await document.getPage(index);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      if (content.items.length > 12_000 || !Number.isFinite(viewport.width * viewport.height) ||
          viewport.width <= 0 || viewport.height <= 0) throw new PdfError("UNSUPPORTED_LAYOUT");
      const { rows, rotated } = readRows(textItems(content.items), viewport.transform);
      const pageText = rows.map((row) => row.text).join("\n");
      if (pageText.length > 80_000 || totalText + pageText.length > 2_000_000) throw new PdfError("UNSUPPORTED_LAYOUT", index);
      const graphics = await assessGraphics(page, viewport.width, viewport.height)
        .catch(() => { throw new PdfError("UNSUPPORTED_LAYOUT", index); });
      const letters = (pageText.match(/[\p{L}\p{N}]/gu) ?? []).length;
      const scan = letters === 0 && (graphics.hasImage || graphics.hasDrawing) || letters < 40 && graphics.imageCoverage >= 0.25;
      const size = { width: viewport.width, height: viewport.height };
      let extracted: ExtractedPage;
      if (scan) {
        if (!readScan) throw new PdfError("NEEDS_OCR", index);
        const { lines, ignoredBorder } = await readScan(index);
        const blocks: Block[] = lines.map((text) => ({ kind: "prose", text, boxes: [] }));
        extracted = { page: index, text: lines.join("\n"), layout: { ...size, blocks, ocr: true } };
        previousHeader = undefined;
        ocrPages.push(index);
        if (ignoredBorder) ocrBorders.push(index);
      } else {
        if (graphics.hasImage) graphicsWarnings.push(index);
        const { blocks, header, ambiguous, text } = readBlocks(rows, index, findColumns(rows, viewport.width, previousHeader), previousHeader);
        previousHeader = header;
        if (ambiguous || rotated || /[\uFFFD\p{Co}]/u.test(pageText)) layoutWarnings.push(index);
        extracted = { page: index, text, layout: { ...size, blocks } };
      }
      totalText += extracted.text.length;
      if (extracted.text.length > 80_000 || totalText > 2_000_000) throw new PdfError("UNSUPPORTED_LAYOUT", index);
      pages.push(extracted);
      page.cleanup();
      progress({ done: index, total: document.numPages });
    }
    if (!pages.some(({ text }) => /[\p{L}\p{N}]/u.test(text))) throw new PdfError("NEEDS_OCR");
    const where = (indices: number[]) => indices.length <= 8 ? indices.join(", ") : `${indices.slice(0, 8).join(", ")} and ${indices.length - 8} more`;
    const warnings: string[] = [];
    if (ocrPages.length) warnings.push(`OCR transcribed PDF pages ${where(ocrPages)}. Verify exact wording and numbers on the originals.`);
    if (ocrBorders.length) warnings.push(`OCR skipped solid border graphics on PDF pages ${where(ocrBorders)}.`);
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
  | { kind: "images" }
  | { kind: "ocr"; page: number }
  | { kind: "result"; result: ExtractedPdf & { chunks: PageChunk[] } }
  | { kind: "error"; code: PdfCode; page?: number };
type OcrReply = OcrResult | { code: "NEEDS_OCR" | "OCR_PAGE_LIMIT" };
type ImageReply = { page?: number } | { code: "UNSUPPORTED_LAYOUT" };

if (!isMainThread && parentPort) {
  const port = parentPort;
  const { bytes, maxPages, maxChunks, maxOcrPages }: {
    bytes: Uint8Array; maxPages: number; maxChunks: number; maxOcrPages: number;
  } = workerData;
  const send = (message: WorkerMessage) => port.postMessage(message);
  const checkImages = () => new Promise<void>((resolve, reject) => {
    port.once("message", (result: ImageReply) => {
      if ("code" in result) reject(new PdfError(result.code));
      else if (result.page !== undefined) reject(new PdfError("IMAGE_LIMIT_EXCEEDED", result.page));
      else resolve();
    });
    send({ kind: "images" });
  });
  const readScan = (page: number) => new Promise<OcrText>((resolve, reject) => {
    port.once("message", (result: OcrReply) => {
      if ("code" in result) reject(new PdfError(result.code, page));
      else resolve(result);
    });
    send({ kind: "ocr", page });
  });
  void (async () => {
    try {
      const result = await extractPdf(bytes, maxPages, (state) => send({ kind: "progress", state }),
        { readScan, checkImages: maxOcrPages ? checkImages : undefined });
      send({ kind: "progress", state: { done: result.pages.length, total: result.pages.length, chunking: true } });
      const { buildChunks } = await import("./chunks.js");
      send({ kind: "result", result: { ...result, chunks: buildChunks(result.pages, maxChunks) } });
    } catch (error) {
      send(error instanceof PdfError
        ? { kind: "error", code: error.code, page: error.page }
        : { kind: "error", code: "UNSUPPORTED_LAYOUT" });
    }
  })();
}

export async function extractPdfInWorker(bytes: Uint8Array, maxPages: number, maxChunks: number,
  progress: (state: ExtractionProgress) => void,
  { signal, maxOcrPages = 0 }: { signal?: AbortSignal; maxOcrPages?: number } = {}): Promise<ExtractedPdf & { chunks: PageChunk[] }> {
  signal?.throwIfAborted();
  const sourceModule = import.meta.url.endsWith(".ts");
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { bytes, maxPages, maxChunks, maxOcrPages },
    execArgv: sourceModule ? ["--import", "tsx"] : [],
    // A development-only loader needs extra heap. The production worker loads compiled JavaScript.
    resourceLimits: { maxOldGenerationSizeMb: sourceModule ? 256 : 128, stackSizeMb: 4 },
  });
  const lifetime = signal ? AbortSignal.any([signal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000);
  const stopOcr = new AbortController();
  const nativeLifetime = AbortSignal.any([lifetime, stopOcr.signal]);
  let scanCount = 0;
  let ocrLifetime: AbortSignal | undefined;
  let ocrWork: Promise<void> | undefined;
  const onAbort = () => { void worker.terminate(); };
  lifetime.addEventListener("abort", onAbort, { once: true });
  if (lifetime.aborted) onAbort();
  try {
    return await new Promise<ExtractedPdf & { chunks: PageChunk[] }>((resolve, reject) => {
      worker.on("message", (message: WorkerMessage) => {
        if (message.kind === "progress") progress(message.state);
        if (message.kind === "images" && !nativeLifetime.aborted) {
          ocrWork = oversizedImagePage(bytes, nativeLifetime)
            .then((page): ImageReply => ({ page }), (): ImageReply => ({ code: "UNSUPPORTED_LAYOUT" }))
            .then((reply) => { if (!nativeLifetime.aborted) worker.postMessage(reply); });
        }
        if (message.kind === "ocr") {
          if (lifetime.aborted) return;
          scanCount += 1;
          if (scanCount > maxOcrPages) {
            worker.postMessage({ code: maxOcrPages ? "OCR_PAGE_LIMIT" : "NEEDS_OCR" } satisfies OcrReply);
            return;
          }
          ocrLifetime ??= AbortSignal.any([nativeLifetime, AbortSignal.timeout(maxOcrMs)]);
          ocrWork = recognizePage(bytes, message.page, ocrLifetime).then((reply) => {
            if (!lifetime.aborted && !stopOcr.signal.aborted) worker.postMessage(reply);
          });
        }
        if (message.kind === "result") resolve(message.result);
        if (message.kind === "error") reject(new PdfError(message.code, message.page));
      });
      worker.on("error", () => reject(new PdfError("UNSUPPORTED_LAYOUT")));
      worker.on("exit", () => reject(signal?.reason ?? new PdfError("UNSUPPORTED_LAYOUT")));
    });
  } finally {
    lifetime.removeEventListener("abort", onAbort);
    stopOcr.abort();
    await worker.terminate();
    await ocrWork;
  }
}
