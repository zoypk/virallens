import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { betterAuth } from 'better-auth';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import type { Pool } from 'pg';
import type { AppConfig } from './config.js';
import { conversationRoutes } from './conversations.js';
import { burstLimit, HttpError, missing, writeError } from './http.js';
import { libraryRoutes } from './library.js';
import { AiError, type AiProvider } from './rag/ai.js';

export function createApp(config: AppConfig, db: Pool, ai: AiProvider) {
  const auth = betterAuth({
    appName: 'ViralLens',
    baseURL: config.appOrigin,
    secret: config.authSecret,
    trustedOrigins: [config.appOrigin],
    database: db,
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
    session: { cookieCache: { enabled: false } },
    advanced: { useSecureCookies: config.secureCookies },
    rateLimit: { enabled: true, window: 60, max: 50 },
    logger: { disabled: true },
  });

  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({
    strictTransportSecurity: config.secureCookies ? undefined : false,
    contentSecurityPolicy: {
      directives: {
        scriptSrc: ["'self'", "'unsafe-inline'"], // Static Next builds embed page bootstrap scripts.
        workerSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.secureCookies ? [] : null,
      },
    },
  }));

  app.get('/health/live', (_req, res) => res.set('Cache-Control', 'no-store').json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await db.query('SELECT 1 FROM schema_migrations LIMIT 1');
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.use('/api', (req, res, next) => {
    const requestId = randomUUID();
    res.locals.requestId = requestId;
    res.set({ 'Cache-Control': 'private, no-store', 'X-Request-Id': requestId });
    const safeMethod = req.method === 'GET' || req.method === 'HEAD';
    if (!safeMethod && req.get('Origin') !== config.appOrigin) {
      throw new HttpError(403, 'INVALID_ORIGIN', 'This request must originate from ViralLens.');
    }
    next();
  });
  app.all('/api/auth/{*authPath}', burstLimit(40, 60_000), (req, _res, next) => {
    const length = req.get('Content-Length');
    if (req.get('Transfer-Encoding') || (length && Number(length) > 8192)) {
      throw new HttpError(413, 'REQUEST_TOO_LARGE', 'The authentication request is too large.');
    }
    next();
  }, toNodeHandler(auth));
  app.get('/api/limits', (_req, res) => res.json({ limits: config.limits, aiConfigured: config.aiConfigured }));

  app.use('/api', async (req, res, next) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session?.user.id) throw new HttpError(401, 'AUTH_REQUIRED', 'Sign in to continue.');
    res.locals.ownerId = session.user.id;
    next();
  });
  app.use('/api', express.json({ limit: '8kb', strict: true, inflate: false }));
  app.use('/api', libraryRoutes(db, config), conversationRoutes(db, ai));
  app.use('/api', () => { throw missing(); });

  // Next's export stores the nested route segment under a directory, while the client requests a dotted filename.
  app.get(/^\/(app|login|signup|privacy|review)\/__next\.\1\.__PAGE__\.txt$/, (req, res, next) => {
    const route = req.params[0];
    res.sendFile(resolve(config.staticDirectory, route, `__next.${route}`, '__PAGE__.txt'), (error) => {
      if (error && !res.headersSent) next();
    });
  });
  app.get('/review/demo.mp4', (_req, res, next) => {
    res.sendFile(resolve('docs', 'demo.mp4'), (error) => {
      if (error && !res.headersSent) next();
    });
  });
  app.use(express.static(config.staticDirectory, { extensions: ['html'], index: 'index.html' }));
  app.get('/{*pagePath}', (_req, res) => {
    res.status(404).sendFile(resolve(config.staticDirectory, '404.html'), (error) => {
      if (error && !res.headersSent) res.status(404).end();
    });
  });

  const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (res.headersSent) return next(new Error('REQUEST_FAILED'));
    if (error instanceof HttpError) return writeError(res, error);
    if (error instanceof AiError) {
      if (error.code === 'EMBEDDING_MODEL_MISMATCH') {
        return writeError(res, new HttpError(409, error.code, 'Replace the affected PDFs to re-index them before using this scope.'));
      }
      const quota = error.code === 'AI_QUOTA_EXCEEDED';
      if (error.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds));
      return writeError(res, new HttpError(quota ? 429 : 503, error.code,
        quota ? 'The AI usage limit was reached. Try again later.' : 'The AI service is unavailable. Try again later.', error.retryable));
    }
    if (error instanceof Error && 'status' in error && (error.status === 400 || error.status === 413 || error.status === 415)) {
      return writeError(res, new HttpError(error.status, 'INVALID_REQUEST', 'The request body is invalid or too large.'));
    }
    console.error('REQUEST_FAILED', res.locals.requestId);
    writeError(res, new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Try again later.', true));
  };
  app.use(handleError);
  return app;
}
