import { once } from 'node:events';
import { createServer } from 'node:http';
import { createApp } from '../../server/app.js';
import { readConfig } from '../../server/config.js';
import { createPool, migrate } from '../../server/db.js';
import type { AiProvider } from '../../server/rag/ai.js';
import { testDatabaseUrl } from './database.js';

export async function launchApp(ai: AiProvider, requestedPort = 0, limits?: Partial<NodeJS.ProcessEnv>) {
  const databaseUrl = testDatabaseUrl();
  const db = createPool(databaseUrl);
  const server = createServer();
  try {
    await migrate(db);
    server.listen(requestedPort, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing TCP server address');
    const origin = `http://127.0.0.1:${address.port}`;
    const config = readConfig({
      ...limits,
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      APP_ORIGIN: origin,
      BETTER_AUTH_SECRET: 'disposable-only-acceptance-tests-736a5edc1197',
      CLOUDFLARE_ACCOUNT_ID: '00000000000000000000000000000000',
      CLOUDFLARE_API_TOKEN: 'disposable-only-acceptance-tests',
    });
    server.on('request', createApp(config, db, ai));
    return { origin, db, config, close: async () => {
      try { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
      finally { await db.end(); }
    } };
  } catch (error) {
    if (server.listening) server.close();
    await db.end();
    throw error;
  }
}
