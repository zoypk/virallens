import { createAuthClient } from 'better-auth/react';
import type { ZodType } from 'zod';
import { errorSchema } from '../shared/api';

export const auth = createAuthClient();

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly retryable: boolean) {
    super(message);
  }
}

export async function request<T>(url: string, schema: ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store', credentials: 'same-origin' });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = errorSchema.safeParse(body);
    if (parsed.success) {
      const { message, code, retryable } = parsed.data.error;
      throw new ApiError(message, response.status, code, retryable);
    }
    throw new ApiError('The request could not be completed.', response.status, 'REQUEST_FAILED', response.status >= 500);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError('The server returned an unexpected response.', 502, 'UNEXPECTED_RESPONSE', true);
  return parsed.data;
}

export function json(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : 'Could not reach ViralLens. Check your connection and try again.';
}

export function formatMiB(bytes: number) {
  return `${Number((bytes / 1024 / 1024).toFixed(1))} MiB`;
}
