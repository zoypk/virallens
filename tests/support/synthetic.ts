import { randomInt } from 'node:crypto';
import { embeddingDimensions, type AiProvider } from '../../server/rag/ai.js';

export const codeQuestion = 'What is the calibration code in the field log?';
export const budgetQuestion = 'What is the expense allowance in the field log?';

export function syntheticPdf(exceptCode?: number, { codePrefix = '', repeatCode = false } = {}) {
  let code = randomInt(100_000, 999_999);
  while (code === exceptCode) code = randomInt(100_000, 999_999);
  const allowance = randomInt(1_000, 9_000);
  const currency = ['EUR', 'GBP', 'INR'][randomInt(3)];
  const title = `Field log ${randomInt(1000, 9999)}`;
  const allowanceAnswer = `Expense allowance: ${allowance} ${currency} per day.`;
  const codeAnswer = `Calibration code: ${code}.`;
  const facts = [allowanceAnswer, codeAnswer];
  const firstPage = randomInt(2);
  const orderedFacts = firstPage === 0 ? facts : [...facts].reverse();
  const codePage = orderedFacts.indexOf(codeAnswer) + 1;
  const baselines = orderedFacts.map(() => randomInt(585, 695));
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [index, fact] of orderedFacts.entries()) {
    const contentId = 5 + index * 2;
    const codeLine = fact === codeAnswer;
    const line = codeLine ? codePrefix + fact : fact;
    const repeat = codeLine && repeatCode ? ` 0 -24 Td (${fact}) Tj` : '';
    const stream = `BT /F1 18 Tf 54 733 Td (${title}) Tj /F1 12 Tf 0 ${baselines[index] - 733} Td (${line}) Tj${repeat} ET\n`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
  }
  let file = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f \n'];
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(Buffer.byteLength(file)).padStart(10, '0')} 00000 n \n`);
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  file += `xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${Buffer.byteLength(file)}\n%%EOF\n`;
  return { bytes: Buffer.from(file), code, codeAnswer, allowanceAnswer, codePage, codeBaseline: baselines[codePage - 1] };
}

export const deterministicAi: AiProvider = {
  embeddingModel: 'test-only-exact-excerpts',
  async embed(texts) {
    return texts.map(() => [1, ...Array<number>(embeddingDimensions - 1).fill(0)]);
  },
  async generate({ question, evidence }) {
    const pattern = question === codeQuestion ? /Calibration code: \d{6}\./ :
      question === budgetQuestion ? /Expense allowance: \d+ [A-Z]{3} per day\./ : undefined;
    const matches = evidence.flatMap(({ sourceId, text }) => {
      const quote = pattern?.exec(text)?.[0];
      return quote ? [{ text: quote, evidence: [{ sourceId, quote }] }] : [];
    });
    const claims = [...new Map(matches.map((claim) => [claim.text, claim])).values()];
    if (!claims.length) return { status: 'abstained', reason: 'insufficient_evidence', claims: [] };
    return { status: claims.length > 1 ? 'conflict' : 'answered', reason: null, claims };
  },
  async verify({ status, claims }) {
    return {
      conflict: status === 'conflict',
      verdicts: claims.map(({ text, evidence }) =>
        evidence.some(({ quote, text: source }) => quote === text && source.includes(quote)) ? 'supported' : 'unsupported'),
    };
  },
};
