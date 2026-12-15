import { createServer } from 'node:http';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { createCloudflareAi } from './rag/ai.js';
import { startIngestionRunner } from './rag/jobs.js';

async function main() {
  const config = readConfig();
  const db = createPool(config.databaseUrl);
  try {
    await migrate(db);
    const ai = createCloudflareAi(config.ai);
    const server = createServer({ requestTimeout: 60_000, headersTimeout: 15_000 }, createApp(config, db, ai));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, '0.0.0.0', resolve);
    });
    const stopRunner = startIngestionRunner({ db, ai, maxPages: config.limits.maxPdfPages,
      maxChunks: config.maxChunks, maxOcrPages: config.limits.maxOcrPages });
    console.log('SERVER_READY', config.port);
    function shutdown() {
      const timer = setTimeout(() => server.closeAllConnections(), 8000);
      timer.unref();
      void Promise.all([stopRunner(), new Promise<void>((resolve) => server.close(() => resolve()))])
        .then(() => db.end())
        .catch(() => { process.exitCode = 1; })
        .finally(() => clearTimeout(timer));
    }
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  } catch (error) {
    await db.end();
    throw error;
  }
}

void main().catch(() => {
  console.error('STARTUP_FAILED');
  process.exitCode = 1;
});
