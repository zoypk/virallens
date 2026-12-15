import { access } from 'node:fs/promises';
import { startIngestionRunner } from '../../server/rag/jobs.js';
import { launchApp } from './app.js';
import { deterministicAi } from './synthetic.js';

await access('out/index.html');
const app = await launchApp(deterministicAi, Number(process.env.E2E_PORT ?? 43128));
const stop = startIngestionRunner({ db: app.db, ai: deterministicAi,
  maxPages: app.config.limits.maxPdfPages, maxChunks: app.config.maxChunks });
console.log(`Browser test server listening on ${app.origin}`);

async function shutdown() {
  await stop();
  await app.close();
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
