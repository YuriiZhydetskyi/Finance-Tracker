// What the mail and the Drive part of the ingest endpoint share: the
// authenticated source, its limits, registration and Storage clean-up.

import type { SupabaseClient } from '@supabase/supabase-js';

export type IngestDeps = {
  db: SupabaseClient;
  newId: () => string;
  log: Pick<Console, 'info' | 'warn' | 'error'>;
};

export type EmailSource = {
  id: string;
  owner_email: string;
  paid_by: string;
  allowed_sender_domains: string[];
  import_after: string;
  /** The *_last_day counts leave out skipped documents, which store nothing. */
  messages_last_day: number;
  drive_receipts_last_day: number;
  drive_products_last_day: number;
  bytes_last_day: number;
  bytes_stored: number;
};

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Mirrors assert_email_import_limits, checked before the upload too so that a
// stolen token cannot keep filling Storage past the limit.
const MAX_IMPORTED_PER_DAY = 100;
const MAX_BYTES_PER_DAY = 300 * 1024 * 1024;
const MAX_BYTES_STORED = 500 * 1024 * 1024;

const LIMIT_ERROR_PATTERN = /rate limit exceeded: (.+)$/;
const LOOKUP_CHUNK_SIZE = 100;

export function assertWithinLimits(
  source: EmailSource,
  importedLastDay: number,
  newBytes: number,
): void {
  if (importedLastDay >= MAX_IMPORTED_PER_DAY) throw limitReached('100 documents a day');
  if (source.bytes_last_day + newBytes > MAX_BYTES_PER_DAY) throw limitReached('300 MiB a day');
  if (source.bytes_stored + newBytes > MAX_BYTES_STORED) {
    throw limitReached('500 MiB stored for this connection in total');
  }
}

function limitReached(limit: string): RequestError {
  return new RequestError(429, `Limit reached: ${limit}`);
}

/**
 * Calls a register RPC for objects that are already in Storage. They are removed
 * only when the database refused: when the answer is lost, the rows may have been
 * committed, and must not point to deleted files. An object kept in vain still
 * counts towards the limit of the connection.
 */
export async function registerUploads(
  deps: IngestDeps,
  rpc: 'register_email_import_message' | 'register_drive_import_file',
  args: Record<string, unknown>,
  bucket: string,
  paths: string[],
): Promise<unknown> {
  let failure: { code?: string; message?: string } = {};
  try {
    const { data, error } = await deps.db.rpc(rpc, args);
    if (!error && data) return data;
    failure = error ?? {};
  } catch {
    // The outcome is as unknown as after an error without a code.
  }
  if (isDatabaseRefusal(failure.code ?? '')) {
    await removeObjects(deps, bucket, paths);
  } else if (paths.length > 0) {
    deps.log.warn('registration outcome unknown, objects kept', { bucket, count: paths.length });
  }
  const limit = LIMIT_ERROR_PATTERN.exec(failure.message ?? '')?.[1];
  if (limit) throw limitReached(limit);
  throw new Error('Registration failed');
}

/**
 * A SQLSTATE means that the transaction was rolled back, and PGRST1xx to 3xx that
 * it never started. Lost connections (class 08, 57P, 40003, PGRST0xx) and answers
 * without a code, such as a gateway timeout, leave it open.
 */
function isDatabaseRefusal(code: string): boolean {
  if (/^PGRST[1-3]\d\d$/.test(code)) return true;
  return /^[0-9A-Z]{5}$/.test(code) && !/^(08|57P|40003)/.test(code);
}

export function isBefore(date: Date | null, limit: string): boolean {
  return date !== null && date.getTime() < new Date(limit).getTime();
}

export function parseTimestamp(value: unknown): Date | null {
  if (typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** PostgREST puts an `in` filter into the URL, whose length is limited. */
export async function lookupInChunks<Row>(
  ids: string[],
  lookup: (chunk: string[]) => PromiseLike<{ data: Row[] | null; error: unknown }>,
): Promise<Row[]> {
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += LOOKUP_CHUNK_SIZE) {
    chunks.push(ids.slice(start, start + LOOKUP_CHUNK_SIZE));
  }
  const results = await Promise.all(chunks.map((chunk) => lookup(chunk)));
  return results.flatMap(({ data, error }) => {
    if (error) throw new Error('Import log lookup failed');
    return data ?? [];
  });
}

export async function removeObjects(
  deps: IngestDeps,
  bucket: string,
  paths: string[],
): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await deps.db.storage.from(bucket).remove(paths);
  if (error) deps.log.warn('orphaned import objects', { bucket, count: paths.length });
}
