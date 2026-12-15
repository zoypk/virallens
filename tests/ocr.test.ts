import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { extractPdfInWorker } from "../server/rag/pdf.js";

const scanName = "fixtures/pdfs/scanned-only.pdf";
const mixedName = "fixtures/pdfs/mixed-text-image.pdf";
const expected = "The visitor meal allowance is INR 444.";
const noProgress = () => {};

test("real OCR creates evidence on the original scan page and preserves native text on mixed PDFs", async () => {
  for (const [name, originalPage] of [[scanName, 1], [mixedName, 2]] as const) {
    const progress: number[] = [];
    const { pages, warnings, chunks } = await extractPdfInWorker(await readFile(name), 10, 100,
      ({ done }) => progress.push(done), { maxOcrPages: 1 });
    assert.equal(pages.length, originalPage);
    assert.deepEqual(pages.filter(({ layout }) => layout.ocr).map(({ page }) => page), [originalPage]);
    assert.ok(pages[originalPage - 1].text.includes(expected));
    assert.deepEqual(chunks.filter(({ text }) => text.includes(expected)).map(({ page }) => page), [originalPage]);
    assert.match(warnings[0], new RegExp(`OCR transcribed PDF pages ${originalPage}\\.`));
    assert.ok(progress.includes(0) && progress.includes(originalPage));
    if (originalPage === 2) assert.match(pages[0].text, /The visitor meal allowance is specified only/);
  }
});

test("an enabled OCR worker refuses unreadable graphics and oversized raster images", async () => {
  const blankPixels = "FFFFFF>";
  const contents = "q 612 0 0 792 0 0 cm /Scan Do Q\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Scan 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>",
    `<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /ASCIIHexDecode /Length ${blankPixels.length} >>\nstream\n${blankPixels}\nendstream`,
    `<< /Length ${contents.length} >>\nstream\n${contents}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f \n"];
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(pdf.length).padStart(10, "0")} 00000 n \n`);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const blank = Buffer.from(pdf + `xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`);
  await assert.rejects(() => extractPdfInWorker(blank, 10, 100, noProgress, { maxOcrPages: 1 }),
    { code: "OCR_UNRELIABLE", page: 1 });

  const oversized = Buffer.from((await readFile(scanName)).toString("latin1")
    .replace("/Width 1240", "/Width 9999").replace("/Height 1754", "/Height 9999"), "latin1");
  await assert.rejects(() => extractPdfInWorker(oversized, 10, 100, noProgress, { maxOcrPages: 1 }),
    { code: "IMAGE_LIMIT_EXCEEDED", page: 1 });
});
