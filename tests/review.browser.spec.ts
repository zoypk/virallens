import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { Pool } from 'pg';
import { z } from 'zod';
import { librarySchema } from '../shared/api.js';
import { deleteTestAccounts, testDatabaseUrl } from './support/database.js';

test('reviewers download the public samples and index a private copy from the empty workspace', async ({ page }, info) => {
  await page.goto('/');
  const skipLink = page.getByRole('link', { name: 'Skip to content' });
  await expect(skipLink).toHaveCSS('clip-path', 'inset(50%)');
  await page.keyboard.press('Tab');
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toHaveCSS('clip-path', 'none');
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();
  await page.getByRole('link', { name: 'Try the sample' }).click();
  await expect(page).toHaveURL(/\/review\/$/);
  await expect(page.getByRole('heading', { name: 'Follow the answer back to the PDF.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Try a scanned PDF' })).toBeVisible();
  await expect(page.getByText('26 US dollars per box', { exact: true })).toBeVisible();
  expect((await page.request.get('/review/__next.review.__PAGE__.txt')).status()).toBe(200);

  const manifestSchema = z.object({ fixtures: z.array(z.object({ file: z.string(), sha256: z.string() })) });
  const manifest = manifestSchema.parse(JSON.parse(await readFile('fixtures/manifest.json', 'utf8')));
  const sampleFiles = [
    ...['policy-v1.pdf', 'policy-v2.pdf'].map((filename) => ({
      filename, sha256: manifest.fixtures.find(({ file }) => file === `pdfs/${filename}`)?.sha256,
    })),
    { filename: 'depot-dispatch-scan.pdf', sha256: 'cb8845c189eb1637aa46b5c3e3d53417d3752209386bc7b49ead9c5a3b11167a' },
  ];
  for (const { filename, sha256 } of sampleFiles) {
    const pending = page.waitForEvent('download');
    await page.getByRole('link', { name: `Download ${filename}` }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(filename);
    const bytes = await readFile(await download.path());
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);
  }
  expect((await page.request.get('/samples/finance-report.pdf')).status()).toBe(404);
  const player = page.getByLabel('Recorded ViralLens walkthrough');
  await expect(player).toHaveAttribute('controls', '');
  await expect(player).toHaveAttribute('poster', '/review-poster.webp');
  const poster = await page.request.get('/review-poster.webp');
  expect(poster.ok()).toBe(true);
  expect(poster.headers()['content-type']).toBe('image/webp');
  await expect(page.getByRole('link', { name: 'Watch the 41-second OCR demo' })).toHaveAttribute('href', '/review/ocr-demo.mp4');
  for (const path of ['/review/demo.mp4', '/review/ocr-demo.mp4']) {
    const video = await page.request.get(path, { headers: { Range: 'bytes=0-63' } });
    expect(video.status()).toBe(206);
    expect(video.headers()['content-type']).toBe('video/mp4');
    expect((await video.body()).subarray(4, 8).toString()).toBe('ftyp');
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath('review-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: info.outputPath('review-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.getByRole('link', { name: 'Create an account' }).click();
  const email = `${randomUUID()}@acceptance.example`;
  try {
    await page.getByLabel('Name', { exact: true }).fill('Sample Reviewer');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill('Browser-only strong password 71684!');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/app\/$/);
    await expect(page.getByRole('link', { name: 'Review guide and downloads' })).toBeVisible();
    await page.getByRole('button', { name: 'Upload sample PDF' }).click();
    const documents = page.getByRole('list', { name: 'Your documents' });
    await expect(documents.getByText('policy-v1.pdf', { exact: true })).toBeVisible();
    await expect(documents.getByText('Ready', { exact: true })).toBeVisible();
    await expect(documents.getByText('Version 1 · 3 pages', { exact: true })).toBeVisible();

    const library = librarySchema.parse(await (await page.request.get('/api/library')).json());
    expect(library.documents).toHaveLength(1);
    const file = await page.request.get(`/api/documents/${library.documents[0].id}/file?version=1`);
    expect(file.status()).toBe(200);
    expect((await file.body()).equals(await readFile('fixtures/pdfs/policy-v1.pdf'))).toBe(true);
  } finally {
    const db = new Pool({ connectionString: testDatabaseUrl() });
    try { await deleteTestAccounts(db, [email]); }
    finally { await db.end(); }
  }
});
