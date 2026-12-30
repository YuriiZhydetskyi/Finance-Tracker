// What every op receives, and the one place where database errors become answers.
// The caller is an unattended agent, so an error always says what to do next.

import type { SupabaseClient } from '@supabase/supabase-js';

export type AgentDeps = {
  db: SupabaseClient;
  newId: () => string;
  log: Pick<Console, 'info' | 'warn' | 'error'>;
};

export type AgentContext = {
  deps: AgentDeps;
  token_id: string;
  owner_email: string;
  /** The token's unfinished run, or null. */
  run_id: string | null;
};

export type Body = Record<string, unknown>;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly next: string | null = null,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

type DbError = { code?: string; message?: string; details?: string | null };

const BY_STATUS: Record<number, [code: string, next: string | null]> = {
  400: ['invalid', null],
  404: ['not_found', 'List the objects again: the id may be stale or mistyped.'],
  409: ['conflict', null],
  429: [
    'daily_limit',
    'Do not retry today. Go on with other work and mention this in the run summary.',
  ],
};

export function toApiError(what: string, error: DbError): ApiError | Error {
  const code = error.code ?? '';
  const message = error.message ?? 'Database error';
  const status = Number(/^PT(\d{3})$/.exec(code)?.[1] ?? 0);
  if (BY_STATUS[status]) {
    const [name, next] = BY_STATUS[status];
    return new ApiError(status, name, message, next);
  }
  // PGRST202/205: PostgREST knows no such function/table. 42883/42P01: Postgres itself.
  if (['PGRST202', 'PGRST205', '42883', '42P01'].includes(code)) {
    return new ApiError(
      503,
      'part_missing',
      `${what} is not deployed in this app yet`,
      'Skip this step, go on with the rest and mention it in the run summary.',
    );
  }
  // A plain RAISE EXCEPTION is a business refusal of an RPC, written to be read.
  if (code === 'P0001') return new ApiError(409, 'refused', message);
  if (code === '23505') {
    return new ApiError(
      409,
      'duplicate',
      `Already exists: ${error.details ?? message}`,
      'Search for the existing one and complete it instead.',
    );
  }
  if (['23514', '23502', '23503'].includes(code) || code.startsWith('22')) {
    return new ApiError(422, 'invalid_value', message, 'Correct the value and send it again.');
  }
  return new Error(`${what}: ${code} ${message}`);
}

export async function rpc<T>(
  ctx: AgentContext | { deps: AgentDeps },
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = await ctx.deps.db.rpc(name, args);
  if (error) throw toApiError(name, error as DbError);
  return data as T;
}

/** The rows of a select, or the matching ApiError. */
export async function rows<T>(
  what: string,
  query: PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw toApiError(what, error as DbError);
  return (data ?? []) as T[];
}

export function text(
  body: Body,
  key: string,
  options: { max: number; pattern?: RegExp; hint?: string },
): string {
  const value = optionalText(body, key, options);
  if (value == null) {
    throw new ApiError(400, 'invalid', `${key} is required`, options.hint ?? null);
  }
  return value;
}

export function optionalText(
  body: Body,
  key: string,
  options: { max: number; pattern?: RegExp; hint?: string },
): string | null {
  const value = body[key];
  if (value == null) return null;
  if (typeof value !== 'string') throw new ApiError(400, 'invalid', `${key} must be text`);
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (trimmed.length > options.max) {
    throw new ApiError(400, 'invalid', `${key} is longer than ${String(options.max)} characters`);
  }
  if (options.pattern && !options.pattern.test(trimmed)) {
    throw new ApiError(400, 'invalid', `${key} has the wrong format`, options.hint ?? null);
  }
  return trimmed;
}

export function oneOf<T extends string>(body: Body, key: string, allowed: readonly T[]): T {
  const value = body[key];
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw new ApiError(400, 'invalid', `${key} must be one of: ${allowed.join(', ')}`);
}

export function textList(body: Body, key: string, max: number): string[] {
  const value = body[key];
  if (value == null) return [];
  if (
    !Array.isArray(value) ||
    value.length > max ||
    !value.every((entry) => typeof entry === 'string' && entry !== '' && entry.length <= 300)
  ) {
    throw new ApiError(400, 'invalid', `${key} must be a list of at most ${String(max)} texts`);
  }
  return [...new Set(value as string[])];
}

export function integer(body: Body, key: string, fallback: number): number {
  const value = body[key];
  if (value == null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ApiError(400, 'invalid', `${key} must be a whole number`);
  }
  return value;
}

/** Drops null, undefined, empty lists and empty objects: they only cost the reader tokens. */
export function compact<T extends object>(row: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => {
      if (value == null) return false;
      if (Array.isArray(value)) return value.length > 0;
      return typeof value !== 'object' || Object.keys(value as object).length > 0;
    }),
  ) as Partial<T>;
}

/** The same key order for equal objects: jsonb does not keep the order it was given. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : entry,
  );
}
