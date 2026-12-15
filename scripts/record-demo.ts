import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rename, writeFile } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";
import { librarySchema } from "../shared/api.js";

const origin = new URL(process.env.LIVE_APP_ORIGIN ?? "http://localhost:3000").origin;
const ocrOnly = process.argv.includes("--ocr-only");
const viewport = { width: 1440, height: 900 };
const captions: { at: number; text: string }[] = [];
const start = performance.now();
const mark = (text: string) => captions.push({ at: performance.now() - start, text });
const beat = (page: Page, ms = 1_300) => page.waitForTimeout(ms);

async function ask(page: Page, question: string, result: RegExp) {
  const transcript = page.getByRole("log", { name: "Conversation" });
  const answers = transcript.locator(".answer");
  const nextAnswer = answers.nth(await answers.count());
  const alert = transcript.getByRole("alert");
  await page.getByLabel("Ask a question").fill(question);
  await beat(page, 800);
  await page.getByRole("button", { name: "Send question" }).click();
  await nextAnswer.or(alert).first().waitFor({ timeout: 75_000 });
  if (await alert.isVisible()) throw new Error(`Demo question failed: ${await alert.innerText()}`);
  if (!result.test(await nextAnswer.innerText())) throw new Error(`Demo question got an unexpected answer: ${await nextAnswer.innerText()}`);
  await beat(page, 2_100);
}

async function removeDocument(page: Page, name: string) {
  await page.getByRole("button", { name: `Delete ${name}`, exact: true }).click();
  await beat(page);
  await page.getByRole("button", { name: "Delete document", exact: true }).click();
  await page.getByText(name, { exact: true }).first().waitFor({ state: "detached" });
}

function timestamp(ms: number) {
  return new Date(ms).toISOString().slice(11, 23).replace(".", ",");
}

async function recordPolicy(page: Page) {
  mark("Upload a fictional policy. The PDF is indexed before chat uses it.");
  await page.getByLabel("Upload PDF").setInputFiles("fixtures/pdfs/policy-v1.pdf");
  await page.getByText("Ready", { exact: true }).waitFor({ timeout: 135_000 });
  await beat(page);
  mark("The current policy allows 18 days of annual leave.");
  const leave = "How much annual leave do full-time employees get?";
  await ask(page, leave, /18\s+(?:paid\s+|working\s+)?days/i);

  mark("The hotel cap citation highlights the evidence in the original table.");
  await ask(page, "What is the hotel reimbursement cap in India?", /3,?000/i);
  await page.getByRole("button", { name: /Source \d+: policy-v1\.pdf, page 2/ }).last().click();
  await page.getByRole("img", { name: "PDF page 2" }).waitFor();
  await beat(page, 3_000);
  await page.getByRole("button", { name: "Close source" }).click();
  mark("If the policy cannot support a fact, the answer abstains.");
  await ask(page, "What is the CEO's personal phone number?", /couldn.t find enough supported evidence/i);

  mark("Replace the policy. The previous version and retained chat leave the workspace.");
  await page.getByRole("button", { name: "Replace policy-v1.pdf" }).click();
  await page.getByLabel("New PDF").setInputFiles("fixtures/pdfs/policy-v2.pdf");
  await beat(page);
  await page.getByRole("button", { name: "Replace document", exact: true }).click();
  await page.getByText("policy-v2.pdf", { exact: true }).first().waitFor();
  await page.getByText("Ready", { exact: true }).waitFor({ timeout: 135_000 });
  mark("The same question now returns 24 days from version 2.");
  await ask(page, leave, /24\s+(?:paid\s+|working\s+)?days/i);
  mark("Deleting the PDF also clears its retained derivatives and the account's chats.");
  await removeDocument(page, "policy-v2.pdf");
  await beat(page);
}

async function recordOcr(page: Page) {
  mark("This PDF has an image-only page. The app reads it with OCR as it indexes the scan.");
  await page.getByLabel("Upload PDF").setInputFiles("public/samples/depot-dispatch-scan.pdf");
  await page.getByText("Ready", { exact: true }).waitFor({ timeout: 135_000 });
  mark("The OCR citation opens the original scan so you can verify the transcription.");
  await ask(page, "What is the courier pickup fee per box?", /(?:\$\s*26\b|(?:USD|US\$)\s*26\b|\b26\s*(?:(?:US|U\.S\.)\s*)?(?:dollars|USD)\b)/i);
  await page.getByRole("button", { name: /Source \d+: depot-dispatch-scan\.pdf, page 1/ }).first().click();
  await page.getByText("OCR-transcribed excerpt", { exact: true }).waitFor();
  await page.getByRole("img", { name: "PDF page 1" }).waitFor();
  await beat(page, 3_000);
  await page.getByRole("button", { name: "Close source" }).click();
  mark("Delete the scan to clear the demo library.");
  await removeDocument(page, "depot-dispatch-scan.pdf");
  await beat(page);
}

async function recordDecision(page: Page) {
  await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Decision I would defend</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#15221d;color:#f2efe5;font:26px system-ui}
main{margin:125px auto;max-width:1050px}header{color:#bfe0ab;font-weight:650;font-size:24px}h1{font:76px Georgia,serif;line-height:1.04;margin:32px 0}p{max-width:850px;line-height:1.6;color:#d7dfd1}small{display:block;border-top:1px solid #728371;margin-top:64px;padding-top:24px;color:#bfe0ab}
</style>
<main><header>ViralLens / Decision I would defend</header>
<h1>Retire old evidence as soon as a replacement is accepted.</h1>
<p>An update can temporarily leave a question unanswered. That is a cost worth paying when the alternative is acting on terms that no longer apply.</p>
<small>Recorded against the production build with real Cloudflare Workers AI and fictional PDFs.</small>
</main></html>`);
  mark("For contracts and policies, a useful answer has to reflect the current document.");
  await beat(page, 6_000);
}

await mkdir("work/demo", { recursive: true });
const directory = await mkdtemp("work/demo/run-");
console.log(`Recording directory ${directory}`);
const browser = await chromium.launch();
const context = await browser.newContext({ baseURL: origin, viewport, recordVideo: { dir: directory, size: viewport } });
const page = await context.newPage();
try {
  await page.goto("/");
  mark(ocrOnly ? "ViralLens • Read an image-only PDF and verify the answer against the scan."
    : "ViralLens • Ask questions about your PDFs and inspect the source behind each answer.");
  await beat(page, 2_000);
  await page.goto("/signup/");
  mark("A fresh account starts with an empty private library.");
  await page.getByLabel("Name", { exact: true }).fill("Demo Reviewer");
  await page.getByLabel("Email", { exact: true }).fill(`demo-${randomUUID().slice(0, 8)}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill(randomBytes(22).toString("base64url"));
  await beat(page);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/app/");
  await beat(page);
  if (!ocrOnly) await recordPolicy(page);
  await recordOcr(page);
  if (!ocrOnly) await recordDecision(page);
} catch (error) {
  await page.screenshot({ path: `${directory}/failure.png`, timeout: 3_000 }).catch(() => undefined);
  try {
    const library = await context.request.get("/api/library", { timeout: 15_000 });
    if (library.status() !== 401) {
      if (!library.ok()) throw new Error(`Library cleanup read failed with HTTP ${library.status()}`);
      for (const document of librarySchema.parse(await library.json()).documents) {
        const deleted = await context.request.delete(`/api/documents/${document.id}`, {
          headers: { Origin: origin }, timeout: 15_000,
        });
        if (!deleted.ok()) throw new Error(`Document cleanup failed with HTTP ${deleted.status()}`);
      }
    }
  } catch (cleanupError) {
    throw new AggregateError([error, cleanupError], "Demo recording and document cleanup failed");
  }
  throw error;
} finally {
  try { await context.close(); }
  finally { await browser.close(); }
}

const video = page.video();
if (!video) throw new Error("Browser video was not recorded");
await rename(await video.path(), `${directory}/recording.webm`);
const finished = performance.now() - start;
await writeFile(`${directory}/captions.srt`, captions.map(({ at, text }, index) =>
  `${index + 1}\n${timestamp(at)} --> ${timestamp(captions[index + 1]?.at ?? finished)}\n${text}\n`).join("\n"));
