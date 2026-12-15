import { execFile } from "node:child_process";
import { promisify } from "node:util";

export type OcrFailure = "OCR_UNAVAILABLE" | "OCR_FAILED" | "OCR_UNRELIABLE";
export type OcrText = { lines: string[]; ignoredBorder: boolean };
export type OcrResult = OcrText | { code: OcrFailure };

const imageSide = 2_000;
const maxPreflightMs = 12_000;
const maxPageMs = 20_000;
export const maxOcrMs = 55_000;
export const maxImagePixels = 12_000_000;
const maxPageImagePixels = 20_000_000;
const execute = promisify(execFile);

async function run(tool: string, args: string[], input: Uint8Array, maxBuffer: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const linux = process.platform === "linux";
  // prlimit execs the tool in place, so cancellation also kills the constrained process.
  const command = linux ? "prlimit" : tool;
  const commandArgs = linux ? ["--as=201326592", "--cpu=10", "--", tool, ...args] : args;
  const env = {
    NODE_ENV: process.env.NODE_ENV,
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TESSDATA_PREFIX: process.env.TESSDATA_PREFIX,
    LANG: "C",
    OMP_THREAD_LIMIT: "1",
  };
  const promise = execute(command, commandArgs, { encoding: "buffer", env, maxBuffer, signal, killSignal: "SIGKILL", windowsHide: true });
  const { child } = promise;
  const closed = new Promise<void>((resolve) => { child.once("close", () => resolve()); });
  child.stdin?.on("error", () => {}); // An early renderer failure may close its input pipe.
  child.stdin?.end(input);
  try {
    return await promise;
  } finally {
    await closed;
  }
}

export async function oversizedImagePage(input: Uint8Array, lifetime: AbortSignal): Promise<number | undefined> {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(maxPreflightMs)]);
  const { stdout } = await run("pdfimages", ["-list", "-"], input, 512_000, signal);
  const rows = stdout.toString("utf8").trimEnd().split("\n");
  if (!rows[0]?.startsWith("page") || !rows[1]?.startsWith("---")) throw new Error("Unknown pdfimages output");
  const totals = new Map<number, number>();
  for (const row of rows.slice(2)) {
    const match = /^\s*(\d+)\s+\d+\s+\S+\s+(\d+)\s+(\d+)\s/.exec(row);
    if (!match) throw new Error("Unknown pdfimages image row");
    const page = Number(match[1]);
    const pixels = Number(match[2]) * Number(match[3]);
    const total = (totals.get(page) ?? 0) + pixels;
    if (pixels > maxImagePixels || total > maxPageImagePixels) return page;
    totals.set(page, total);
  }
  return undefined;
}

interface OcrLine {
  words: string[];
  right: number;
  gaps: number;
}

interface OcrBlock { left: number; top: number; right: number; bottom: number }
interface Raster { width: number; height: number; pixels: Buffer }

function readRaster(buffer: Buffer): Raster | undefined {
  const header = /^P5\n(\d+) (\d+)\n255\n/.exec(buffer.toString("ascii", 0, 64));
  if (!header) return undefined;
  const width = Number(header[1]);
  const height = Number(header[2]);
  const pixels = buffer.subarray(header[0].length);
  if (!width || !height || width > imageSide || height > imageSide || pixels.length !== width * height) return undefined;
  return { width, height, pixels };
}

function uniformBorder(image: Raster, { left, top, right, bottom }: OcrBlock): boolean {
  if (left < 0 || left > 1 || right < image.width - 1 || right > image.width || top < 0 || bottom > image.height ||
      bottom - top > image.height * 0.03 || (top > 1 && bottom < image.height - 1)) return false;
  for (let y = top; y < bottom; y += 1) {
    const start = image.width * y;
    const row = image.pixels.subarray(start + left, start + right);
    if (row.some((pixel) => pixel !== row[0])) return false;
  }
  return true;
}

function readLines(tsv: string, image: Raster): OcrText | undefined {
  const lines = new Map<string, OcrLine>();
  const blocks = new Map<string, OcrBlock>();
  let wordCount = 0;
  let sum = 0;
  let ignoredBorders = 0;
  for (const record of tsv.split("\n")) {
    const [level, , block, paragraph, line, , x, y, w, h, confidence, text] = record.trimEnd().split("\t");
    if (level !== "5" || !text) continue;
    const [left, top, width, height, conf] = [x, y, w, h, confidence].map(Number);
    if (![left, top, width, height].every(Number.isSafeInteger) || !Number.isFinite(conf) || width <= 0 || height <= 0 ||
        /[\u0000-\u001f\u007f\uFFFD]/u.test(text)) return undefined;
    const right = left + width;
    const bottom = top + height;
    if (conf < (/\p{N}/u.test(text) ? 75 : 45)) {
      // A full-width graphic flush with the image edge may be recognized as letters.
      if (ignoredBorders >= 2 || conf >= 25 || !/^[A-Za-z]{1,3}$/.test(text) ||
          !uniformBorder(image, { left, top, right, bottom })) return undefined;
      ignoredBorders += 1;
      continue;
    }
    const key = `${block}/${paragraph}/${line}`;
    const current = lines.get(key) ?? { words: [], right: left, gaps: 0 };
    if (left - current.right > 2 * height) {
      if (/\p{N}/u.test(text)) return undefined;
      current.gaps += 1;
    }
    current.right = right;
    current.words.push(text);
    lines.set(key, current);
    const bounds = blocks.get(block);
    blocks.set(block, bounds ? {
      left: Math.min(bounds.left, left), top: Math.min(bounds.top, top),
      right: Math.max(bounds.right, right), bottom: Math.max(bounds.bottom, bottom),
    } : { left, top, right, bottom });
    wordCount += 1;
    sum += conf;
    if (wordCount > 2_500 || lines.size > 160 || blocks.size > 70) return undefined;
  }
  const output = [...lines.values()];
  if (wordCount < 3 || sum / wordCount < 83 || output.filter(({ gaps }) => gaps > 0).length > 1) return undefined;
  // shortcut: reject competing columns, revisit when scanned layout can be validated against page geometry.
  const regions = [...blocks.values()];
  if (regions.some((left, i) => regions.slice(i + 1).some((right) =>
    (left.right < right.left || right.right < left.left) &&
    Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top) > 8))) return undefined;
  return { lines: output.map(({ words }) => words.join(" ")), ignoredBorder: ignoredBorders > 0 };
}

export async function recognizePage(input: Uint8Array, page: number, lifetime: AbortSignal): Promise<OcrResult> {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(maxPageMs)]);
  try {
    const image = await run("pdftoppm", ["-f", String(page), "-l", String(page), "-singlefile",
      "-cropbox", "-hide-annotations", "-gray", "-scale-to", String(imageSide), "-"], input, imageSide ** 2 + 128, signal);
    const raster = readRaster(image.stdout);
    if (image.stderr.length || !raster) return { code: "OCR_FAILED" };
    const result = await run("tesseract", ["stdin", "stdout", "-l", "eng", "--psm", "3", "--dpi", "220", "tsv"],
      image.stdout, 512_000, signal);
    return readLines(result.stdout.toString("utf8"), raster) ?? { code: "OCR_UNRELIABLE" };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && (error.code === "ENOENT" || error.code === 127)) {
      return { code: "OCR_UNAVAILABLE" };
    }
    return { code: "OCR_FAILED" };
  }
}
