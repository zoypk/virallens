import type { RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { idSchema } from '../shared/api.js';

declare module 'express-serve-static-core' {
  interface Locals {
    ownerId: string;
    requestId: string;
  }
}
export type Handler = RequestHandler;

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryable = false) {
    super(message);
  }
}

export function missing() {
  return new HttpError(404, 'NOT_FOUND', 'This item could not be found.');
}

export function changed() {
  return new HttpError(409, 'DOCUMENT_SET_CHANGED', 'Your library changed. Refresh it and ask again.', true);
}

export function validId(raw: unknown) {
  const result = idSchema.safeParse(raw);
  if (!result.success) throw missing();
  return result.data;
}

export function readInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, 'INVALID_REQUEST', 'Check the request fields and try again.');
  return parsed.data;
}

export const positiveInt = z.string().regex(/^[1-9][0-9]{0,8}$/).transform(Number);

export function writeError(res: Response, error: HttpError) {
  res.status(error.status).json({
    error: { code: error.code, message: error.message, requestId: res.locals.requestId, retryable: error.retryable },
  });
}

export function burstLimit(limit: number, windowMs: number, byUser = false) {
  return rateLimit({
    windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    ...(byUser ? { keyGenerator: (_req, res) => res.locals.ownerId } : {}),
    handler: (_req, res) => writeError(res, new HttpError(429, 'RATE_LIMITED', 'Too many requests. Wait and try again.', true)),
  });
}
