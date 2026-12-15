import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const dir = new URL('../work/submission/ocr-sources/', import.meta.url);
await mkdir(dir, { recursive: true });
const width = 1224;
const height = 1584;
const browser = await chromium.launch();
let jpeg: Buffer;
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Depot dispatch notice</title>
<style>
* { box-sizing: border-box }
body { margin: 0; padding: 100px 108px; font: 31px/1.45 Arial, sans-serif; color: #252525; background: #fbfaf7; }
header { font-size: 23px; font-weight: bold; letter-spacing: .11em; text-transform: uppercase; }
h1 { font-size: 59px; margin: 26px 0 34px; line-height: 1.12; }
main { max-width: 900px; }
p { margin: 25px 0; }
</style>
<main>
<header>Cedar Ridge Depot</header>
<h1>Dispatch notice</h1>
<p>The courier pickup fee is 26 US dollars per box.</p>
<p>Pickup closes at noon on weekdays. Ask the front desk for spare labels.</p>
<p>Keep a copy of this notice with the outgoing shipment forms.</p>
</main></html>`);
  jpeg = await page.screenshot({ type: 'jpeg', quality: 88 });
} finally {
  await browser.close();
}

const render = 'q 612 0 0 792 0 0 cm /Scan Do Q\n';
const objects = [
  Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
  Buffer.from('<< /Type /Pages /Count 1 /Kids [3 0 R] >>'),
  Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Scan 4 0 R >> >> /Contents 5 0 R >>'),
  Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`), jpeg, Buffer.from('\nendstream')]),
  Buffer.from(`<< /Length ${render.length} >>\nstream\n${render}endstream`),
];
const pdf = [Buffer.from('%PDF-1.4\n%\xC4\xE5\xF2\xEF\n', 'latin1')];
const offsets = ['0000000000 65535 f \n'];
let position = pdf[0].length;
for (const [index, content] of objects.entries()) {
  offsets.push(`${String(position).padStart(10, '0')} 00000 n \n`);
  const object = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), content, Buffer.from('\nendobj\n')]);
  pdf.push(object);
  position += object.length;
}
pdf.push(Buffer.from(`xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`));
await writeFile(new URL('depot-dispatch-scan.pdf', dir), Buffer.concat(pdf));
