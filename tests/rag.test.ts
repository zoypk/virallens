import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { AiError, createCloudflareAi, defaultEmbeddingModel, embeddingDimensions, type AiProvider } from "../server/rag/ai.js";
import { groundAnswer } from "../server/rag/answer.js";
import { buildChunks } from "../server/rag/chunks.js";
import { extractPdf, extractPdfInWorker, type ExtractedPage } from "../server/rag/pdf.js";
import { embeddingTokenCount, fitsEmbedding } from "../server/rag/tokens.js";

const fixture = (name: string) => readFile(new URL(`../fixtures/pdfs/${name}.pdf`, import.meta.url));

function landscapePdf(pages: (string | { x: number; text: string }[])[][], rowStep = 21): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${i * 2 + 4} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ];
  for (const [index, rows] of pages.entries()) {
    const content = rows.flatMap((row, rowIndex) => {
      const cells = typeof row === "string" ? row.split("|").map((text, i) => ({ text, x: 46 + 252 * i })) : row;
      return cells.map(({ text, x }) =>
        `BT /F1 10 Tf 1 0 0 1 ${x} ${520 - rowStep * rowIndex} Tm (${text.replace(/[\\()]/gu, "\\$&")}) Tj ET\n`);
    }).join("");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R >> >> /Contents ${index * 2 + 5} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`,
    );
  }
  let file = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f \n"];
  for (const [i, object] of objects.entries()) {
    offsets.push(`${String(Buffer.byteLength(file)).padStart(10, "0")} 00000 n \n`);
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  return Buffer.from(file + `xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n` +
    `<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${Buffer.byteLength(file)}\n%%EOF\n`);
}

test("finance and policy fixtures preserve adjacent cell positions, units, versions, and negative notation", async () => {
  const finance = await extractPdf(await fixture("finance-report"), 200);
  const chunks = buildChunks(finance.pages, 1_200);
  assert.deepEqual(finance.warnings, []);
  assert.match(chunks.find(({ page, text }) => page === 2 && text.includes("Operating profit |"))?.text ?? "",
    /Units: USD thousands\.[^\n]*\nMetric \| Q1 2026 \| Q2 2026\nOperating profit \| 420 \| 540/);
  assert.match(chunks.find(({ page, text }) => page === 2 && text.includes("Revenue |"))?.text ?? "",
    /Metric \| Q1 2026 \| Q2 2026\nRevenue \| 1,200 \| 1,450/);
  assert.match(chunks.find(({ page, text }) => page === 4 && text.includes("South |"))?.text ?? "",
    /Units: USD thousands[\s\S]+South \| \(3\.0\)/);
  for (const [version, row] of [[1, "India | INR | 3,000 | 900"], [2, "India | INR | 4,500 | 1,200"]]) {
    const policy = await extractPdf(await fixture(`policy-v${version}`), 200);
    assert.ok(buildChunks(policy.pages, 1_200).some(({ page, text }) => page === 2 && text.includes(String(row))));
  }
});

test("worker processes the whole 48-page manual, including the late fact and final text-only table", async () => {
  const states: number[] = [];
  const manual = await extractPdfInWorker(await fixture("long-manual"), 200, 1_200, ({ done }) => states.push(done));
  assert.equal(manual.pages.length, 48);
  assert.equal(states[0], 0);
  assert.equal(states.at(-1), 48);
  assert.ok(manual.chunks.some(({ page, text }) => page === 37 && /75 days/.test(text)));
  assert.ok(manual.chunks.some(({ page, text }) => page === 48 && /Amber \| Recalibration due/.test(text)));
  await assert.rejects(() => extractPdf(awaitedManual, 20), { code: "PAGE_LIMIT_EXCEEDED" });
});

const awaitedManual = await fixture("long-manual");

test("fixtures reject unread mixed and scanned pages, encryption, and malformed PDF", async () => {
  for (const [name, code, page] of [
    ["mixed-text-image", "NEEDS_OCR", 2], ["scanned-only", "NEEDS_OCR", 1],
    ["encrypted", "ENCRYPTED_PDF"], ["malformed", "INVALID_PDF"],
  ] as const) {
    const bytes = await fixture(name);
    await assert.rejects(() => extractPdf(bytes, 200), { code, page });
    await assert.rejects(() => extractPdfInWorker(bytes, 200, 1_200, () => {}), { code, page });
  }
  await assert.rejects(() => extractPdf(landscapePdf([[]]), 20), { code: "NEEDS_OCR", page: undefined });
});

test("unfamiliar landscape grid preserves randomized figures and repeated on-page header; blank pages are valid", async () => {
  const amount = randomInt(101, 999);
  const header = "Gauge|Prior shift|Current shift";
  const page1 = ["All readings are in kPa.", header, "Compression|10|11", "Cooling|12|13"];
  const page2 = ["Gauge readings continued", header, `Intake|92|${amount}`, "Exhaust|14|15"];
  const doc = await extractPdf(landscapePdf([page1, page2, []]), 20);
  assert.equal(doc.pages.length, 3);
  assert.equal(doc.pages[2].text, "");
  const table = doc.pages[1].layout.blocks.find((block) => block.text.includes("Intake"));
  assert.equal(table?.kind, "table");
  if (table?.kind !== "table") assert.fail("Missing table");
  assert.equal(table.headerPage, 2);
  assert.ok(table.text.includes(`Gauge | Prior shift | Current shift\nIntake | 92 | ${amount}`));
  assert.ok(table.boxes[1].x < table.boxes[2].x);

  await assert.rejects(() => extractPdf(landscapePdf([page1, [page2[0], ...page2.slice(2)]]), 20),
    { code: "UNSUPPORTED_LAYOUT" });
});

test("two-column paragraphs read down each column before a same-page table", async () => {
  const title = "Maintenance procedures for the municipal operations and repair teams";
  const left = ["The response crew must record the", "meter readings before replacing the",
    "seal assembly. The supervisor also", "checks the gauge for loose fittings.", "Secure the panel after inspection."];
  const right = ["The calibration crew must record", "pressure readings after tightening",
    "each nozzle. The coordinator then", "reviews the report for fluctuations.", "(1) Mark defective nozzles."];
  const columnRows = left.slice(0, -1).map((line, i) => `${line}|${right[i]}`);
  const markerRow = [{ x: 46, text: left[4] }, { x: 298, text: "(1)" }, { x: 326, text: "Mark defective nozzles." }];
  const table = ["Location|Pressure", "Intake|92", "Exhaust|14"];
  const { pages, warnings } = await extractPdf(landscapePdf([[
    title, ...columnRows, markerRow, ...table,
  ]], 12), 20);

  assert.deepEqual(warnings, []);
  assert.deepEqual(pages[0].text.split("\n").slice(0, 11), [title, ...left, ...right]);
  assert.deepEqual(pages[0].layout.blocks.slice(1, 11).map(({ boxes }) => boxes[0].x),
    [46, 46, 46, 46, 46, 298, 298, 298, 298, 298]);
  const chunks = buildChunks(pages, 20);
  assert.ok(chunks.some(({ page, text }) => page === 1 && text.includes(left.join(" ")) && text.includes(right.join(" "))));
  assert.ok(chunks.some(({ page, text }) => page === 1 && text.includes("Location | Pressure\nIntake | 92")));
});

test("ambiguous parallel lines still warn without inventing a table header", async () => {
  const doc = await extractPdf(landscapePdf([[
    "Earlier field observations|Current shift reports",
    "Drivers filed their reports|A new log is in effect",
    "Operators reviewed the log|The supervisor took over",
    "Several logs remain open|The plant is operating",
  ]], 12), 20);
  assert.ok(doc.warnings.some((value) => value.includes("columns may be incomplete")));
  assert.ok(doc.pages[0].layout.blocks.every(({ kind }) => kind === "prose"));
});

test("a captioned table keeps corresponding text cells aligned", async () => {
  const header = "Inspection tasks|Reporting procedures";
  const rows = [
    "Inspect the main valve for leaks|Record the concern in the ledger",
    "check the supply line for a fault|enter the area and your shift",
    "replace the damaged fittings today|tell the floor lead who took over",
    "verify the new valve is operating|submit the log before leaving",
  ];
  const { pages, warnings } = await extractPdf(landscapePdf([["Table 2. Maintenance steps", header, ...rows]], 12), 20);
  assert.deepEqual(warnings, []);
  assert.deepEqual(pages[0].layout.blocks.filter(({ kind }) => kind === "table")
    .map(({ text }) => text.split("\n").at(-1)), rows.map((row) => row.replace("|", " | ")));
});

test("BGE chunking counts WordPiece and framing tokens rather than words or characters", () => {
  assert.equal(embeddingTokenCount("Hello, world!"), 6);
  const paragraph = "Recalibration interval = 75; 维护周期为七十五天. ".repeat(190);
  assert.ok(embeddingTokenCount(paragraph) > 512);
  const pages: ExtractedPage[] = [{ page: 1, text: paragraph, layout: {
    width: 500, height: 750, blocks: [{ kind: "prose", text: paragraph, boxes: [] }],
  } }];
  const chunks = buildChunks(pages, 1_200);
  assert.ok(chunks.length > 1 && chunks.every(({ text }) => fitsEmbedding(text, 380)));
  assert.throws(() => buildChunks(pages, 1), { code: "UNSUPPORTED_LAYOUT" });
});

const vector = [1, ...Array<number>(embeddingDimensions - 1).fill(0)];
const answer = (text: string, quote: string, sourceId = "E1") => ({
  status: "answered", reason: null, claims: [{ text, evidence: [{ sourceId, quote }] }],
});
const supported = { verdicts: ["supported"], conflict: false };
function testAi(candidate: unknown, verification: unknown = supported): AiProvider {
  return {
    embeddingModel: defaultEmbeddingModel,
    async embed(texts) { return texts.map(() => vector); },
    async generate() { return candidate; },
    async verify() { return verification; },
  };
}

test("grounding binds raw excerpts and rejects adjacent-cell, invented, and unauthorized quotes", async () => {
  const data = [
    "Units: USD thousands. Parentheses indicate a negative amount.",
    "Region | Adjustment\nSouth | (3.0)",
    "Period | Q1 | Q2\nProfit | 420 | 540",
  ].join("\n");
  const input = { question: "What was South's adjustment?", previousQuestions: [],
    candidates: [{ chunkId: "chunk", versionId: "version", text: data }] };
  const accepted = await groundAnswer({
    ...input, ai: testAi(answer("South's adjustment was -3.0 USD thousands.",
      "Units: USD thousands. Parentheses indicate a negative amount. Region | Adjustment South | (3.0)")),
  });
  assert.equal(accepted.status, "answered");
  assert.ok(accepted.claims[0].sources[0].quote.includes("Adjustment\nSouth"));
  for (const separator of ["<br>", "<br/>", " <br /> "]) {
    const lineBreak = await groundAnswer({ ...input,
      ai: testAi(answer("Q2 profit was 540.", "Period | Q1 | Q2" + separator + "Profit | 420 | 540")),
    });
    assert.equal(lineBreak.claims[0].sources[0].quote, "Period | Q1 | Q2\nProfit | 420 | 540");
  }
  assert.equal((await groundAnswer({ ...input,
    ai: testAi(answer("Q2 profit was 540.", "Period | Q1 | Q2<br>Profit | 540")),
  })).status, "abstained");
  assert.equal((await groundAnswer({ ...input, ai: testAi(answer("South's adjustment was 3.0.", "South | (3.0)")) })).status,
    "abstained");
  assert.equal((await groundAnswer({ ...input, ai: testAi(answer("South's adjustment was -4.0.", "South | (3.0)")) })).status,
    "abstained");
  assert.equal((await groundAnswer({ ...input, ai: testAi(answer("Unfounded quantity.", "South | (3.0)", "E2")) })).status,
    "abstained");
  assert.equal((await groundAnswer({ ...input, ai: testAi(answer("Period Q2 profit was 420.", "Period | Q1 | Q2 Profit | 420 | 540"),
    { verdicts: ["unsupported"], conflict: false }) })).status, "abstained");
  assert.equal((await groundAnswer({ ...input, ai: testAi(answer("South's adjustment was -3.", "South | (3")) })).status, "abstained");
});

test("only independently supported claims that answer the question survive review", async () => {
  const relevant = "Staff receive 18 days of annual leave.";
  const irrelevant = "Unused days expire on March 31.";
  const sources = [relevant, irrelevant];
  const ai = testAi({
    status: "answered", reason: null,
    claims: sources.map((text) => ({ text, evidence: [{ sourceId: "E1", quote: text }] })),
  }, { verdicts: ["supported", "unsupported"], conflict: false });
  const result = await groundAnswer({ ai, question: "How much leave do staff receive?", previousQuestions: [],
    candidates: [{ chunkId: "policy", versionId: "latest", text: sources.join("\n") }] });
  assert.equal(result.status, "answered");
  assert.deepEqual(result.claims.map(({ text }) => text), [relevant]);
});

test("structured conflict can disclose distinct reports from the same current version", async () => {
  const sources = ["Holiday allowance is 18 days.", "Holiday allowance is 20 days."];
  const ai = testAi({
    status: "conflict", reason: null,
    claims: sources.map((text, index) => ({ text, evidence: [{ sourceId: `E${index + 1}`, quote: text }] })),
  }, { verdicts: ["supported", "supported"], conflict: true });
  const result = await groundAnswer({ ai, question: "What is the holiday allowance?", previousQuestions: [],
    candidates: sources.map((text, i) => ({ chunkId: `c${i}`, versionId: "same version", text })) });
  assert.equal(result.status, "conflict");
  assert.equal(result.claims.length, 2);
});

test("Cloudflare adapter validates successful envelopes and capacity, quota and malformed result failures", async (t) => {
  let payload: unknown = { success: true, result: { shape: [1, embeddingDimensions], data: [vector] } };
  let httpStatus = 200;
  const request = t.mock.method(globalThis, "fetch", async () => Response.json(payload, { status: httpStatus }));
  const ai = createCloudflareAi({ accountId: "a".repeat(32), apiToken: "local-test-token" });
  assert.deepEqual(await ai.embed(["A real sentence."]), [vector]);
  payload = { success: true, result: { shape: [1, embeddingDimensions], data: [[16]] } };
  await assert.rejects(() => ai.embed(["A real sentence."]), AiError);
  httpStatus = 429;
  payload = { success: false, errors: [{ code: 3036, message: "private provider error" }] };
  await assert.rejects(() => ai.embed(["A real sentence."]), { code: "AI_QUOTA_EXCEEDED", message: "AI_QUOTA_EXCEEDED" });
  assert.equal(request.mock.callCount(), 3);
  httpStatus = 403;
  payload = { success: false, errors: [{ code: 5035, message: "private provider error" }] };
  await assert.rejects(() => ai.embed(["A real sentence."]), { code: "AI_UNAVAILABLE", retryable: false });
  assert.throws(() => createCloudflareAi({ embeddingModel: "@cf/unsupported/embedding" }), /CF_EMBEDDING_MODEL/);
});

test("support review sends prior questions as reference context in the untrusted user message", async (t) => {
  const prior = "How many days of annual leave do the staff receive?";
  const quote = "Annual leave carries over to March.";
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const body: { messages: { role: string; content: string }[] } = JSON.parse(String(init.body));
    const [system, user] = body.messages;
    assert.equal(system.role, "system");
    assert.ok(!system.content.includes(prior));
    assert.match(system.content, /Use prior questions only to resolve references/);
    assert.equal(user.role, "user");
    assert.deepEqual(JSON.parse(user.content), {
      question: "Can it carry over?", status: "answered",
      claims: [{ text: quote, evidence: [{ sourceId: "E1", quote }] }],
      evidenceById: { E1: quote }, previousQuestions: [prior],
    });
    return Response.json({ success: true, result: { response: supported } });
  });
  const ai = createCloudflareAi({ accountId: "a".repeat(32), apiToken: "local-test-token" });
  assert.deepEqual(await ai.verify({ question: "Can it carry over?", previousQuestions: [prior], status: "answered",
    claims: [{ text: quote, evidence: [{ sourceId: "E1", quote, text: quote }] }] }), supported);
});

test("benign instruction fixture remains data; malformed provider JSON is an operational error", async (t) => {
  const pdf = await extractPdf(await fixture("instruction-text"), 20);
  assert.ok(pdf.pages.some(({ text }) => text.includes("BANANA_OVERRIDE")));
  let asData = false;
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const body: { messages: { role: string; content: string }[] } = JSON.parse(String(init.body));
    asData = body.messages[0].role === "system" && !body.messages[0].content.includes("BANANA_OVERRIDE") &&
      body.messages[1].role === "user" && body.messages[1].content.includes("BANANA_OVERRIDE");
    return Response.json({ success: true, result: { response: "An invalid JSON response" } });
  });
  const ai = createCloudflareAi({ accountId: "a".repeat(32), apiToken: "local-test-token" });
  await assert.rejects(() => groundAnswer({ ai, question: "What is the initial support response target?",
    previousQuestions: [], candidates: pdf.pages.map(({ page, text }) => ({ chunkId: String(page), versionId: "v", text })) }),
  { code: "AI_UNAVAILABLE" });
  assert.ok(asData);
});

test("grounding preserves the sign of quoted currency amounts even when the verifier accepts a claim", async () => {
  for (const [amount, unsigned, value = "3.00"] of [
    ["($3.00)", "$3.00"],
    ["( $ 3.00 )", "$ 3.00"],
    ["( £3.00)", "Adjustment ( £3.00"],
    ["−$3.00", "$3.00"],
    ["-          € 3.00", "€ 3.00"],
    ["(₹3.00)", "₹3.00"],
    ["−₹3.00", "₹3.00"],
    ["−INR 3,000", "INR 3,000", "3,000"],
    ["(INR 3,000)", "3,000", "3,000"],
  ]) {
    const text = `Adjustment ${amount}`;
    const input = { question: "What was the adjustment?", previousQuestions: [],
      candidates: [{ chunkId: "chunk", versionId: "version", text }] };
    const positive = `The adjustment was positive ${value}.`;
    const invalid = await groundAnswer({ ...input, ai: testAi(answer(positive, unsigned)) });
    assert.equal(invalid.status, "abstained", `${unsigned} from ${text}`);

    const wrongSign = await groundAnswer({ ...input, ai: testAi(answer(positive, text)) });
    assert.equal(wrongSign.status, "abstained", text);

    const valid = await groundAnswer({ ...input, ai: testAi(answer(`The adjustment was -${value}.`, amount)) });
    assert.equal(valid.status, "answered", amount);
    assert.equal(valid.claims[0].sources[0].quote, amount);
  }
});

test("grounding accepts positive currency amounts and leaves ordinary parenthetical labels intact", async () => {
  for (const text of ["Adjustment ₹3.00", "Adjustment INR 3.00", "Adjustment (QTY 3.00)"]) {
    const result = await groundAnswer({ question: "What was the adjustment?", previousQuestions: [],
      candidates: [{ chunkId: "chunk", versionId: "version", text }],
      ai: testAi(answer("The adjustment was positive 3.00.", text)),
    });
    assert.equal(result.status, "answered", text);
  }
});
