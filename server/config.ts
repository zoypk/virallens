import { resolve } from 'node:path';
import { z } from 'zod';

const envInteger = (fallback: number, max: number) => z.coerce.number().int().positive().max(max).default(fallback);
const optionalText = z.string().trim().transform((text) => text || undefined).optional();

const environment = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: envInteger(3000, 65535),
  APP_ORIGIN: optionalText,
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(1).optional(),
  RENDER_EXTERNAL_URL: optionalText,
  BETTER_AUTH_URL: optionalText,
  BETTER_AUTH_SECRET: z.string().min(32),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  MAX_UPLOAD_BYTES: envInteger(20 * 1024 ** 2, 50 * 1024 ** 2),
  MAX_PDF_PAGES: envInteger(200, 500),
  MAX_OCR_PAGES: z.coerce.number().int().min(0).max(10).default(0),
  MAX_DOCUMENTS_PER_USER: envInteger(10, 100),
  MAX_BYTES_PER_USER: envInteger(50 * 1024 ** 2, 500 * 1024 ** 2),
  MAX_CHUNKS_PER_DOCUMENT: envInteger(1200, 3000),
  MAX_DATABASE_BYTES: envInteger(700 * 1024 ** 2, 20 * 1024 ** 3),
  JOB_CONCURRENCY: z.coerce.number().int().min(1).max(1).default(1),
  CLOUDFLARE_ACCOUNT_ID: optionalText,
  CLOUDFLARE_API_TOKEN: optionalText,
  CF_EMBEDDING_MODEL: optionalText,
  CF_CHAT_MODEL: optionalText,
});

function normalizeOrigin(value: string): URL {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('APP_ORIGIN and BETTER_AUTH_URL must be bare HTTP(S) origins');
  }
  return url;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = environment.safeParse(env);
  if (!parsed.success) {
    const variables = parsed.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Invalid startup configuration: ${variables.join(', ')}`);
  }
  const values = parsed.data;
  const site = normalizeOrigin(values.APP_ORIGIN ?? values.RENDER_EXTERNAL_URL ?? `http://localhost:${values.PORT}`);
  const auth = normalizeOrigin(values.BETTER_AUTH_URL ?? site.origin);
  if (site.origin !== auth.origin) throw new Error('APP_ORIGIN and BETTER_AUTH_URL must match');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname);
  if (values.NODE_ENV === 'production' && site.protocol !== 'https:' && !local) {
    throw new Error('A deployed APP_ORIGIN must use HTTPS');
  }

  return {
    port: values.PORT,
    appOrigin: site.origin,
    trustProxy: (values.TRUST_PROXY_HOPS ?? (env.RENDER === 'true' ? 1 : 0)) || false,
    authSecret: values.BETTER_AUTH_SECRET,
    secureCookies: site.protocol === 'https:',
    databaseUrl: values.DATABASE_URL,
    staticDirectory: resolve('out'),
    limits: {
      maxUploadBytes: values.MAX_UPLOAD_BYTES,
      maxPdfPages: values.MAX_PDF_PAGES,
      maxOcrPages: values.MAX_OCR_PAGES,
      maxDocumentsPerUser: values.MAX_DOCUMENTS_PER_USER,
      maxBytesPerUser: values.MAX_BYTES_PER_USER,
    },
    maxChunks: values.MAX_CHUNKS_PER_DOCUMENT,
    maxDatabaseBytes: values.MAX_DATABASE_BYTES,
    aiConfigured: Boolean(values.CLOUDFLARE_ACCOUNT_ID && values.CLOUDFLARE_API_TOKEN),
    ai: {
      accountId: values.CLOUDFLARE_ACCOUNT_ID,
      apiToken: values.CLOUDFLARE_API_TOKEN,
      embeddingModel: values.CF_EMBEDDING_MODEL,
      chatModel: values.CF_CHAT_MODEL,
    },
  };
}

export type AppConfig = ReturnType<typeof readConfig>;
