import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { deleteTestAccounts, testDatabaseUrl } from './support/database.js';
import { budgetQuestion, codeQuestion, syntheticPdf } from './support/synthetic.js';

const password = 'Browser-only strong password 71684!';
const accountEmails: string[] = [];

async function signup(page: Page, name: string) {
  const email = `${randomUUID()}@acceptance.example`;
  accountEmails.push(email);
  await page.goto('/signup/');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/app\/?$/);
  return email;
}

async function ask(page: Page, question: string) {
  const entry = page.getByLabel('Ask a question');
  await entry.fill(question);
  await page.getByRole('button', { name: 'Send question' }).click();
}

async function login(page: Page, email: string, value: string) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
}

function pdfUpload(name: string, buffer: Buffer) {
  return { name, mimeType: 'application/pdf', buffer };
}

async function upload(page: Page, file: string | ReturnType<typeof pdfUpload>) {
  const input = page.getByLabel('Upload PDF');
  await expect(input).toBeEnabled();
  await input.setInputFiles(file);
}

test.afterAll(async () => {
  const db = new Pool({ connectionString: testDatabaseUrl() });
  try { await deleteTestAccounts(db, accountEmails); }
  finally { await db.end(); }
});

test('two private sessions upload, inspect citations, replace, delete and sign back in', async ({ page, browser }, info) => {
  const source = syntheticPdf();
  const updated = syntheticPdf(source.code);
  const sourceName = 'unfamiliar-field-log.pdf';
  const replacementName = 'updated-field-log.pdf';
  expect((await page.request.get('/')).status()).toBe(200);
  expect((await page.request.get('/privacy/')).status()).toBe(200);
  const email = await signup(page, 'First Reviewer');
  let secondSession: BrowserContext | undefined;
  try {
    await upload(page, pdfUpload(sourceName, source.bytes));
    await expect(page.getByText('Ready', { exact: true })).toBeVisible();
    await ask(page, codeQuestion);
    await expect(page.getByText(source.codeAnswer, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: `Source 1: ${sourceName}, page ${source.codePage}` }).click();
    await expect(page.getByRole('img', { name: `PDF page ${source.codePage}` })).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download PDF' }).click();
    expect((await readFile(await (await download).path())).equals(source.bytes)).toBe(true);
    await page.screenshot({ path: info.outputPath('desktop-citation.png') });
    await page.getByRole('button', { name: 'Close source' }).click();

    secondSession = await browser.newContext({ baseURL: new URL(page.url()).origin });
    const otherPage = await secondSession.newPage();
    const otherEmail = await signup(otherPage, 'Second Reviewer');
    await expect(otherPage.getByText(sourceName, { exact: true })).toHaveCount(0);
    await expect(otherPage.getByText(source.codeAnswer, { exact: true })).toHaveCount(0);
    const other = syntheticPdf(source.code);
    await upload(otherPage, pdfUpload('other-private-log.pdf', other.bytes));
    await expect(otherPage.getByText('Ready', { exact: true })).toBeVisible();
    await ask(otherPage, budgetQuestion);
    await expect(otherPage.getByText(other.allowanceAnswer, { exact: true })).toBeVisible();
    await expect(page.getByText('other-private-log.pdf', { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: `Replace ${sourceName}` }).click();
    await page.getByLabel('New PDF').setInputFiles(pdfUpload(replacementName, updated.bytes));
    await page.getByRole('button', { name: 'Replace document', exact: true }).click();
    await expect(page.getByText(source.codeAnswer, { exact: true })).toHaveCount(0);
    await expect(page.getByText('Ready', { exact: true })).toBeVisible();
    await ask(page, codeQuestion);
    await expect(page.getByText(updated.codeAnswer, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: `Delete ${replacementName}` }).click();
    await page.getByRole('button', { name: 'Delete document', exact: true }).click();
    await expect(page.getByText(updated.codeAnswer, { exact: true })).toHaveCount(0);
    await expect(page.getByText(replacementName, { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page.getByRole('heading', { name: 'Log in to ViralLens' })).toBeVisible();
    await page.goto('/app/', { waitUntil: 'commit' });
    await expect(page).toHaveURL(/\/login\/?$/);
    await login(page, email, 'deliberately incorrect password');
    await expect(page.getByText('The email or password is incorrect.')).toBeVisible();
    await login(page, otherEmail, password);
    await expect(page).toHaveURL(/\/app\/?$/);
    await expect(page.getByText('other-private-log.pdf', { exact: true })).toBeVisible();
    await expect(page.getByText(sourceName, { exact: true })).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await ask(page, 'Who owns the workshop building?');
    await expect(page.getByText('I couldn’t find enough supported evidence.')).toBeVisible();
    await page.screenshot({ path: info.outputPath('mobile-abstention.png') });
    await page.getByRole('button', { name: 'Open library' }).click();
    await expect(page.getByText('other-private-log.pdf', { exact: true })).toBeVisible();
    await upload(page, 'fixtures/pdfs/scanned-only.pdf');
    await expect(page.getByText('Failed', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('mobile-unreadable.png') });
    await page.getByRole('button', { name: 'Close library' }).click();
    await expect(page.getByLabel('Ask a question')).toBeEditable();
  } finally {
    await secondSession?.close();
  }
});
