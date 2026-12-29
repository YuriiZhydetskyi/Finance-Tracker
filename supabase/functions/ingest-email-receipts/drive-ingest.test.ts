import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../_shared/encoding.ts';
import { detectFile } from './file-type.ts';
import { createHandler, type EmailSource, type IngestDeps } from './handler.ts';

const SOURCE: EmailSource = {
  id: '01SOURCE00000000000000000A',
  owner_email: 'owner@example.com',
  paid_by: 'owner@example.com',
  allowed_sender_domains: ['edeka.de'],
  import_after: '2026-10-01T00:00:00.000Z',
  messages_last_day: 0,
  drive_receipts_last_day: 0,
  drive_products_last_day: 0,
  bytes_last_day: 0,
  bytes_stored: 0,
};
const FIRST_ID = '01ID0000000000000000000001';
const REVISION = 'a'.repeat(64);

const PDF = '%PDF-1.4\n';
const JPEG = '\xff\xd8\xff\xe0JFIF';
const PNG = '\x89PNG\r\n\x1a\n';
const WEBP = 'RIFF\x10\x00\x00\x00WEBPVP8 ';
const HEIC = '\x00\x00\x00\x18ftypheic\x00\x00\x00\x00';

type Result = { data: unknown; error: { message: string; code?: string } | null };

function makeDeps(
  options: {
    source?: Partial<EmailSource>;
    register?: Result;
    known?: { provider_file_id: string; revision: string }[];
  } = {},
) {
  const rpc = vi.fn((name: string, _args?: unknown): Promise<Result> =>
    Promise.resolve(
      name === 'authenticate_email_import_source'
        ? { data: [{ ...SOURCE, ...options.source }], error: null }
        : (options.register ?? {
            data: { status: 'registered', stored: true, reason: null, batch_id: null },
            error: null,
          }),
    ),
  );
  const filters: [string, unknown][] = [];
  const select = {
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return select;
    },
    in: () => Promise.resolve({ data: options.known ?? [], error: null }),
  };
  const upload = vi.fn((_path: string, _bytes: Uint8Array, _options: unknown) =>
    Promise.resolve({ data: {}, error: null }),
  );
  const remove = vi.fn((_paths: string[]) => Promise.resolve({ data: [], error: null }));
  const bucket = vi.fn((_name: string) => ({ upload, remove }));
  let counter = 0;
  const deps: IngestDeps = {
    db: {
      rpc,
      from: () => ({ select: () => select }),
      storage: { from: bucket },
    } as unknown as IngestDeps['db'],
    newId: () => `01ID${String((counter += 1)).padStart(22, '0')}`,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
  const registered = () =>
    rpc.mock.calls.find((call) => call[0] === 'register_drive_import_file')?.[1] as
      { p_folder: string; p_file: Record<string, unknown> } | undefined;
  return { deps, rpc, upload, remove, bucket, filters, registered };
}

async function call(deps: IngestDeps, body: unknown) {
  const response = await createHandler(deps)(
    new Request('https://example.test/ingest-email-receipts', {
      method: 'POST',
      headers: { Authorization: `Bearer fte_${'A'.repeat(43)}` },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, body: (await response.json()) as unknown };
}

function driveFile(content: string, overrides: Record<string, unknown> = {}) {
  return {
    op: 'ingest_drive_receipt',
    file_id: 'driveFile1',
    revision: REVISION,
    name: 'Scan 1',
    created_at: Date.parse('2026-12-28T10:00:00Z'),
    byte_size: content.length,
    content: btoa(content),
    ...overrides,
  };
}

describe('Drive files', () => {
  it('wants the files whose id or revision is not in the log of that folder', async () => {
    const { deps, filters } = makeDeps({
      known: [
        { provider_file_id: 'known', revision: 'r1' },
        { provider_file_id: 'replaced', revision: 'r1' },
      ],
    });
    const result = await call(deps, {
      op: 'drive_pending',
      folder: 'products',
      files: [
        { id: 'known', revision: 'r1' },
        { id: 'replaced', revision: 'r2' },
        { id: 'new', revision: 'r1' },
      ],
    });
    expect(result).toEqual({
      status: 200,
      body: { wanted: ['replaced', 'new'], before_import_after: 0 },
    });
    expect(filters).toEqual([
      ['source_id', SOURCE.id],
      ['folder', 'products'],
    ]);
  });

  it('does not want files created before the connection, and says how many there are', async () => {
    const { deps, rpc } = makeDeps();
    const old = Array.from({ length: 300 }, (_, index) => ({
      id: `old${String(index)}`,
      revision: 'r1',
      created_at: Date.parse('2025-06-01T00:00:00Z'),
    }));
    const today = { id: 'today', revision: 'r1', created_at: Date.parse('2026-12-29T09:00:00Z') };
    const result = await call(deps, {
      op: 'drive_pending',
      folder: 'receipts',
      files: [...old, today],
    });
    expect(result.body).toEqual({ wanted: ['today'], before_import_after: 300 });
    expect(rpc).not.toHaveBeenCalledWith('register_drive_import_file', expect.anything());
  });

  it.each([
    ['an unknown folder', { folder: 'other', files: [] }],
    ['a malformed id', { folder: 'receipts', files: [{ id: '../x', revision: 'r' }] }],
    ['a missing revision', { folder: 'receipts', files: [{ id: 'x' }] }],
    [
      'too many files',
      {
        folder: 'receipts',
        files: Array.from({ length: 501 }, () => ({ id: 'x', revision: 'r' })),
      },
    ],
  ])('rejects a listing with %s', async (_name, body) => {
    const { deps } = makeDeps();
    expect((await call(deps, { op: 'drive_pending', ...body })).status).toBe(400);
  });

  it('stores a scanned receipt under the owner prefix and registers it', async () => {
    const { deps, upload, bucket, remove, registered } = makeDeps();
    const result = await call(deps, driveFile(PDF));

    expect(result).toEqual({ status: 200, body: { status: 'imported', reason: null } });
    const path = `owner@example.com/drive/${SOURCE.id}/${FIRST_ID}.pdf`;
    expect(bucket).toHaveBeenCalledWith('receipts');
    expect(upload).toHaveBeenCalledWith(path, expect.anything(), {
      contentType: 'application/pdf',
      upsert: false,
    });
    expect(registered()).toMatchObject({
      p_folder: 'receipts',
      p_file: {
        id: FIRST_ID,
        provider_file_id: 'driveFile1',
        revision: REVISION,
        original_filename: 'Scan 1',
        file_created_at: '2026-12-28T10:00:00.000Z',
        mime_type: 'application/pdf',
        original_size_bytes: PDF.length,
        content_sha256: await sha256Hex(new TextEncoder().encode(PDF)),
        storage_path: path,
        reason: null,
      },
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it('stores a product label in the packaging inbox, typed by its content', async () => {
    const { deps, upload, bucket, registered } = makeDeps();
    await call(deps, driveFile(JPEG, { op: 'ingest_drive_product', name: 'label.pdf' }));

    expect(bucket).toHaveBeenCalledWith('packaging');
    expect(upload.mock.calls[0]?.[0]).toBe(`inbox/${SOURCE.id}/${FIRST_ID}.jpg`);
    expect(registered()).toMatchObject({
      p_folder: 'products',
      p_file: { mime_type: 'image/jpeg' },
    });
  });

  it.each([
    ['an iPhone photo', HEIC, {}, 'unsupported_type:heic'],
    ['an unknown type', 'plain text', { name: 'receipt.pdf' }, 'unsupported_type'],
    [
      'a file older than the connection',
      PDF,
      { created_at: Date.parse('2026-09-01T00:00:00Z') },
      'before_import_after',
    ],
    [
      'an oversized file sent without content',
      '',
      { byte_size: 10 * 1024 * 1024 + 1, content: undefined },
      'file_too_large',
    ],
  ])('records %s as skipped without storing it', async (_name, content, overrides, reason) => {
    const { deps, upload, registered } = makeDeps({
      register: { data: { status: 'registered', stored: false, reason }, error: null },
    });
    const result = await call(deps, driveFile(content, overrides));

    expect(result).toEqual({ status: 200, body: { status: 'skipped', reason } });
    expect(upload).not.toHaveBeenCalled();
    expect(registered()?.p_file).toMatchObject({ reason, storage_path: null, mime_type: null });
  });

  it('allows larger product scans than receipts', async () => {
    const { deps, registered } = makeDeps();
    const size = 12 * 1024 * 1024;
    await call(deps, driveFile(PDF, { op: 'ingest_drive_product', byte_size: size }));
    expect(registered()?.p_file).toMatchObject({ reason: null });
  });

  it.each([
    ['a duplicate', { status: 'registered', stored: false, reason: null }, 'duplicate'],
    [
      'a known label',
      { status: 'registered', stored: false, reason: 'duplicate_content' },
      'skipped',
    ],
    ['a known version', { status: 'known', stored: false }, 'known'],
  ])('removes the upload of %s', async (_name, data, status) => {
    const { deps, remove } = makeDeps({ register: { data, error: null } });
    const result = await call(deps, driveFile(PDF));
    expect(result.body).toMatchObject({ status });
    expect(remove).toHaveBeenCalledWith([`owner@example.com/drive/${SOURCE.id}/${FIRST_ID}.pdf`]);
  });

  it('removes the upload when the database refuses the registration', async () => {
    const limit = '500 MiB stored for this connection in total';
    const limited = makeDeps({
      register: {
        data: null,
        error: { code: 'P0001', message: `Email import rate limit exceeded: ${limit}` },
      },
    });
    expect(await call(limited.deps, driveFile(PDF))).toEqual({
      status: 429,
      body: { error: `Limit reached: ${limit}` },
    });
    expect(limited.remove).toHaveBeenCalledTimes(1);

    const broken = makeDeps({
      register: { data: null, error: { code: '23505', message: 'secret_detail' } },
    });
    expect(await call(broken.deps, driveFile(PDF))).toEqual({
      status: 500,
      body: { error: 'Internal error' },
    });
    expect(broken.remove).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['is lost', { data: null, error: { code: '', message: 'TypeError: fetch failed' } }],
    ['is empty', { data: null, error: null }],
  ])('keeps the upload when the answer of the database %s', async (_name, register) => {
    const { deps, remove } = makeDeps({ register });
    expect((await call(deps, driveFile(PDF))).status).toBe(500);
    expect(remove).not.toHaveBeenCalled();
  });

  it('records a skipped file even when the limits for documents are used up', async () => {
    const { deps, registered } = makeDeps({
      source: { drive_receipts_last_day: 100, bytes_stored: 500 * 1024 * 1024 },
      register: {
        data: { status: 'registered', stored: false, reason: 'unsupported_type:heic' },
        error: null,
      },
    });
    expect((await call(deps, driveFile(HEIC))).status).toBe(200);
    expect(registered()?.p_file).toMatchObject({ reason: 'unsupported_type:heic' });
  });

  it('counts the new file towards the bytes before it uploads anything', async () => {
    const { deps, upload } = makeDeps({ source: { bytes_stored: 500 * 1024 * 1024 - 1 } });
    expect((await call(deps, driveFile(PDF))).status).toBe(429);
    expect(upload).not.toHaveBeenCalled();
  });

  it('counts the daily limit for each folder separately', async () => {
    const source = { drive_receipts_last_day: 100, messages_last_day: 100 };
    const receipts = makeDeps({ source });
    expect((await call(receipts.deps, driveFile(PDF))).status).toBe(429);
    expect(receipts.upload).not.toHaveBeenCalled();

    const products = makeDeps({ source });
    const result = await call(products.deps, driveFile(JPEG, { op: 'ingest_drive_product' }));
    expect(result.status).toBe(200);
  });

  it.each([
    ['no content', { content: undefined }],
    ['broken base64', { content: '***' }],
    ['no size', { byte_size: undefined }],
    ['no revision', { revision: '' }],
  ])('rejects a file with %s', async (_name, overrides) => {
    const { deps, upload } = makeDeps();
    expect((await call(deps, driveFile(PDF, overrides))).status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });
});

describe('detectFile', () => {
  const bytes = (value: string) => Uint8Array.from(value, (character) => character.charCodeAt(0));

  it.each([
    [PDF, { kind: 'supported', mimeType: 'application/pdf' }],
    [JPEG, { kind: 'supported', mimeType: 'image/jpeg' }],
    [PNG, { kind: 'supported', mimeType: 'image/png' }],
    [WEBP, { kind: 'supported', mimeType: 'image/webp' }],
    [HEIC, { kind: 'unsupported', name: 'heic' }],
    ['RIFF\x10\x00\x00\x00WAVE', { kind: 'unsupported', name: null }],
    ['', { kind: 'unsupported', name: null }],
  ])('recognises %j by its first bytes', (value, expected) => {
    expect(detectFile(bytes(value))).toEqual(expected);
  });
});
