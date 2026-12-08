import { createClient } from '@supabase/supabase-js';
import { config } from './config.js';

const boundedFetch: typeof fetch = (input, init) => {
  const deadline = AbortSignal.timeout(8000);
  const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  return fetch(input, { ...init, signal });
};
const options = {
  auth: { autoRefreshToken: false, persistSession: false },
  global: { fetch: boundedFetch },
};
export const admin = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, options);
export const auth = createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, options);
export const userDb = (token: string) => createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, {
  ...options, global: { ...options.global, headers: { Authorization: 'Bearer ' + token } },
});

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function db<T>(promise: PromiseLike<{ data: T; error: { code?: string; message: string } | null }>): Promise<T> {
  const { data, error } = await promise;
  if (error) {
    if (error.code && /^PT(409|429)$/.test(error.code)) throw new HttpError(Number(error.code.slice(2)), error.message);
    throw new Error('Database operation failed', { cause: error });
  }
  return data;
}

export async function row<T>(promise: PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>): Promise<T | null> {
  const data = await db(promise);
  return (Array.isArray(data) ? data[0] : data) as T | null ?? null;
}
