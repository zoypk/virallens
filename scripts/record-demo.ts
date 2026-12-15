import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";

const origin = process.env.LIVE_APP_ORIGIN ?? "http://localhost:3000";
const directory = "work/demo";
const viewport = { width: 1440, height: 900 };
const captions: { at: number; text: string }[] = [];
const start = performance.now();
const mark = (text: string) => captions.push({ at: performance.now() - start, text });
const beat = (page: Page, ms = 1_600) => page.waitForTimeout(ms);

async function ask(page: Page, question: string, result: RegExp) {
  await page.getByLabel("Ask a question").fill(question);
  await beat(page, 800);
  await page.getByRole("button", { name: "Send question" }).click();
  await page.getByText(result).last().waitFor({ timeout: 75_000 });
  await beat(page, 3_000);
}

function timestamp(ms: number) {
  return new Date(ms).toISOString().slice(11, 23).replace(".", ",");
}

await mkdir(directory, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ baseURL: origin, viewport, recordVideo: { dir: directory, size: viewport } });
const page = await context.newPage();
try {
  await page.goto("/");
  mark("ViralLens • Ask questions about your PDFs and inspect the source behind each answer.");
  await beat(page, 3_200);
  await page.goto("/signup/");
  mark("A fresh account starts with an empty private library.");
  await page.getByLabel("Name", { exact: true }).fill("Demo Reviewer");
  await page.getByLabel("Email", { exact: true }).fill(`demo-${randomUUID().slice(0, 8)}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill(randomBytes(22).toString("base64url"));
  await beat(page);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/app/");
  await beat(page, 1_800);
  mark("Upload a fictional policy. The PDF is indexed before chat uses it.");
  await page.getByLabel("Upload PDF").setInputFiles("fixtures/pdfs/policy-v1.pdf");
  await page.getByText("Ready", { exact: true }).waitFor({ timeout: 135_000 });
  await beat(page, 2_200);
  mark("The Workers AI answer reports 18 days and links to page 1.");
  const leave = "How much annual leave do full-time employees get?";
  await ask(page, leave, /18\s+(?:paid\s+|working\s+)?days/i);
  await page.getByRole("button", { name: /Source \d+: policy-v1\.pdf, page 1/ }).first().click();
  await page.getByRole("img", { name: "PDF page 1" }).waitFor();
  await beat(page, 3_400);
  await page.getByRole("button", { name: "Close source" }).click();

  mark("Hotel caps sit next to meal caps. The second citation points to the original table.");
  await ask(page, "What is the hotel reimbursement cap in India?", /3,?000/i);
  await page.getByRole("button", { name: /Source \d+: policy-v1\.pdf, page 2/ }).last().click();
  await page.getByRole("img", { name: "PDF page 2" }).waitFor();
  await beat(page, 3_700);
  await page.getByRole("button", { name: "Close source" }).click();
  mark("If the policy cannot support a fact, the answer abstains.");
  await ask(page, "What is the CEO's personal phone number?", /couldn.t find enough supported evidence/i);

  mark("Replace the policy. The previous version and retained chat leave the workspace.");
  await page.getByRole("button", { name: "Replace policy-v1.pdf" }).click();
  await page.getByLabel("New PDF").setInputFiles("fixtures/pdfs/policy-v2.pdf");
  await beat(page, 2_100);
  await page.getByRole("button", { name: "Replace document", exact: true }).click();
  await page.getByText("policy-v2.pdf", { exact: true }).first().waitFor();
  await page.getByText("Ready", { exact: true }).waitFor({ timeout: 135_000 });
  mark("The same question now returns 24 days from version 2.");
  await ask(page, leave, /24\s+(?:paid\s+|working\s+)?days/i);
  mark("Deleting the PDF also clears its retained derivatives and the account's chats.");
  await page.getByRole("button", { name: "Delete policy-v2.pdf" }).click();
  await beat(page, 2_000);
  await page.getByRole("button", { name: "Delete document", exact: true }).click();
  await page.getByText("policy-v2.pdf", { exact: true }).first().waitFor({ state: "detached" });
  await beat(page, 2_500);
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
  await beat(page, 8_000);
} finally {
  await context.close();
  const recorded = await page.video()?.path();
  if (recorded) await rename(recorded, `${directory}/recording.webm`);
  await browser.close();
}

const finished = performance.now() - start;
await writeFile(`${directory}/captions.srt`, captions.map(({ at, text }, index) =>
  `${index + 1}\n${timestamp(at)} --> ${timestamp(captions[index + 1]?.at ?? finished)}\n${text}\n`).join("\n"));
