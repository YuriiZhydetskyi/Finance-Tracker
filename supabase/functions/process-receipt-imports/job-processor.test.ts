import { describe, expect, it, vi } from 'vitest';
import { AiProviderError } from '../_shared/receipt-ai/providers/ai-provider.ts';
import type { AiCallTrace } from '../_shared/receipt-ai/types.ts';
import { auditReceiptEvidence, checkReceiptArithmetic, validateBulkDocument } from './domain.ts';
import { processJob } from './job-processor.ts';
import type { BulkProvider, ChunkedBulkProvider, ImportFile, Job, WorkerDeps } from './types.ts';

type DbResult = { data: unknown; error: unknown };
type TableCall = {
  table: string;
  op: 'select' | 'insert' | 'update';
  payload: unknown;
  filters: unknown[][];
};

/**
 * Chainable stand-in for the supabase-js query builder: every method returns
 * the same promise-backed object, so any chain shape resolves to the canned
 * answer for its table/operation once awaited.
 */
function createFakeDb(options: {
  file: Omit<ImportFile, 'agent_submitted_at'> & Partial<ImportFile>;
  document?: string;
  rpc?: (name: string, args: Record<string, unknown>) => DbResult;
}) {
  const tableCalls: TableCall[] = [];
  let nextAttemptId = 1;

  function answer(call: TableCall): DbResult {
    if (call.table === 'receipt_import_files') return { data: options.file, error: null };
    if (call.table === 'categories') return { data: [{ name: 'Інше' }], error: null };
    if (call.table === 'receipt_import_attempts') {
      if (call.op === 'insert') return { data: { id: nextAttemptId++ }, error: null };
      return { data: null, error: null };
    }
    return { data: [], error: null };
  }

  function from(table: string) {
    const call: TableCall = { table, op: 'select', payload: null, filters: [] };
    tableCalls.push(call);
    const result = Promise.resolve().then(() => answer(call));
    const builder = Object.assign(result, {
      select: () => builder,
      insert: (payload: unknown) => {
        call.op = 'insert';
        call.payload = payload;
        return builder;
      },
      update: (payload: unknown) => {
        call.op = 'update';
        call.payload = payload;
        return builder;
      },
      eq: (...args: unknown[]) => {
        call.filters.push(['eq', ...args]);
        return builder;
      },
      neq: () => builder,
      in: () => builder,
      not: () => builder,
      order: () => builder,
      limit: () => builder,
      single: () => builder,
      maybeSingle: () => builder,
    });
    return builder;
  }

  const rpc = vi.fn((name: string, args: Record<string, unknown> = {}): Promise<DbResult> =>
    Promise.resolve(options.rpc?.(name, args) ?? { data: null, error: null }),
  );
  const download = vi.fn(() =>
    Promise.resolve({ data: new Blob([options.document ?? 'image']), error: null }),
  );
  const createSignedUrl = vi.fn(() =>
    Promise.resolve({ data: { signedUrl: 'https://signed.test/receipt' }, error: null }),
  );
  const db = {
    from,
    rpc,
    storage: { from: () => ({ download, createSignedUrl }) },
  } as unknown as WorkerDeps['db'];

  const attemptUpdates = () =>
    tableCalls
      .filter((call) => call.table === 'receipt_import_attempts' && call.op === 'update')
      .map((call) => ({
        id: call.filters.find((filter) => filter[0] === 'eq' && filter[1] === 'id')?.[2],
        ...(call.payload as Record<string, unknown>),
      }));
  const attemptInserts = () =>
    tableCalls
      .filter((call) => call.table === 'receipt_import_attempts' && call.op === 'insert')
      .map((call) => call.payload as Record<string, unknown>);

  return { db, rpc, download, createSignedUrl, attemptUpdates, attemptInserts };
}

const trace: AiCallTrace = { provider: 'gemini', model: 'gemini-test' };

function makeProviders() {
  const primaryParse = vi.fn<BulkProvider['parseBulkDetailed']>();
  const fallbackParse = vi.fn<ChunkedBulkProvider['parseBulkDetailed']>();
  const fallbackChunk = vi.fn<ChunkedBulkProvider['parseBulkChunkDetailed']>();
  const primary: BulkProvider = { name: 'gemini', parseBulkDetailed: primaryParse };
  const fallback: ChunkedBulkProvider = {
    name: 'anthropic',
    parseBulkDetailed: fallbackParse,
    parseBulkChunkDetailed: fallbackChunk,
  };
  return { primary, fallback, primaryParse, fallbackParse, fallbackChunk };
}

function makeDeps(db: WorkerDeps['db'], providers: ReturnType<typeof makeProviders>) {
  return {
    db,
    primary: providers.primary,
    fallback: providers.fallback,
    cronToken: 'cron-secret',
    fetch: vi.fn<typeof fetch>(),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } satisfies WorkerDeps;
}

const validReceipt = {
  document_kind: 'receipt',
  classification_reason: 'Cash receipt',
  store: 'Lidl',
  store_address: null,
  date: '2026-08-01',
  time: '12:30',
  currency: 'EUR',
  total_orig: 3,
  total_raw_text: 'SUMME EUR 3,00',
  article_count: 2,
  article_count_raw_text: '2 Artikel',
  items: [
    {
      product_name: 'Milk',
      qty: 2,
      unit_price_orig: 1.5,
      category_suggestion: null,
      product_code: null,
      source_ordinal: 1,
      raw_text: '2 x 1,50 Milk 3,00',
      row_kind: 'item',
      qty_evidence: 'explicit_multiplier',
      printed_line_total_orig: 3,
    },
  ],
};

const job: Job = { msg_id: 42, read_count: 1, import_file_id: 'file-1' };

describe('processJob', () => {
  it('routes invalid manual JSON to review without calling any provider', async () => {
    const fake = createFakeDb({
      file: {
        id: 'file-1',
        storage_path: null,
        mime_type: 'application/json',
        force_receipt: false,
        manual_json: {},
        parsed_json: null,
      },
    });
    const providers = makeProviders();

    const result = await processJob(makeDeps(fake.db, providers), job);

    expect(result).toEqual({ id: 'file-1', status: 'needs_review' });
    expect(fake.rpc).toHaveBeenCalledTimes(1);
    expect(fake.rpc).toHaveBeenCalledWith(
      'complete_manual_receipt_import_exception',
      expect.objectContaining({ p_file_id: 'file-1', p_msg_id: 42 }),
    );
    expect(providers.primaryParse).not.toHaveBeenCalled();
    expect(providers.fallbackParse).not.toHaveBeenCalled();
    expect(providers.fallbackChunk).not.toHaveBeenCalled();
    expect(fake.download).not.toHaveBeenCalled();
    expect(fake.attemptInserts().map((row) => row.stage)).toEqual(['worker', 'manual_json']);
    expect(fake.attemptUpdates()).toEqual([
      expect.objectContaining({ id: 2, status: 'rejected', diagnosis_code: 'invalid_manual_json' }),
      expect.objectContaining({
        id: 1,
        status: 'succeeded',
        diagnosis_code: 'invalid_manual_json',
      }),
    ]);
  });

  it('finalizes a receipt that passes arithmetic and evidence gates', async () => {
    const fixture = validateBulkDocument(validReceipt);
    expect(checkReceiptArithmetic(fixture)?.matches).toBe(true);
    expect(auditReceiptEvidence(fixture).ok).toBe(true);

    const fake = createFakeDb({
      file: {
        id: 'file-1',
        storage_path: 'user/file-1.jpg',
        mime_type: 'image/jpeg',
        force_receipt: false,
        manual_json: null,
        parsed_json: null,
      },
      rpc: (name, args) =>
        name === 'finalize_receipt_import'
          ? {
              data: {
                status: 'saved',
                receipt_id: (args.p_receipt as { id: string }).id,
              },
              error: null,
            }
          : { data: null, error: null },
    });
    const providers = makeProviders();
    providers.primaryParse.mockResolvedValue({ value: validReceipt as never, trace });

    const result = await processJob(makeDeps(fake.db, providers), job);

    expect(result).toEqual({ id: 'file-1', status: 'saved' });
    expect(providers.primaryParse).toHaveBeenCalledTimes(1);
    expect(providers.primaryParse.mock.calls[0]?.[0]).toBe(btoa('image'));
    expect(providers.fallbackParse).not.toHaveBeenCalled();
    expect(fake.rpc).toHaveBeenCalledTimes(1);
    const [name, args] = fake.rpc.mock.calls[0]!;
    expect(name).toBe('finalize_receipt_import');
    expect(args).toMatchObject({ p_file_id: 'file-1', p_msg_id: 42 });
    expect(args.p_items).toHaveLength(validReceipt.items.length);
    expect(args.p_receipt).toMatchObject({
      store: 'Lidl',
      total_orig: 3,
      photo_url: 'https://signed.test/receipt',
    });
    expect(fake.attemptInserts().map((row) => row.stage)).toEqual(['worker', 'primary_parse']);
    expect(fake.attemptUpdates()).toEqual([
      expect.objectContaining({ id: 2, status: 'succeeded', provider: 'gemini' }),
      expect.objectContaining({ id: 1, status: 'succeeded', diagnosis_code: 'saved' }),
    ]);
  });

  it('schedules the next delivery when the primary provider fails on the first read', async () => {
    const fake = createFakeDb({
      file: {
        id: 'file-1',
        storage_path: 'user/file-1.jpg',
        mime_type: 'image/jpeg',
        force_receipt: false,
        manual_json: null,
        parsed_json: null,
      },
    });
    const providers = makeProviders();
    providers.primaryParse.mockRejectedValue(new AiProviderError('timeout', 'slow', trace));

    const result = await processJob(makeDeps(fake.db, providers), job);

    expect(result).toEqual({ id: 'file-1', status: 'queued' });
    expect(fake.rpc).toHaveBeenCalledTimes(1);
    expect(fake.rpc).toHaveBeenCalledWith('schedule_receipt_import_retry', {
      p_file_id: 'file-1',
      p_msg_id: 42,
      p_read_count: 1,
      p_error_message: 'Час очікування відповіді gemini вичерпано.',
      p_delay_seconds: 30,
    });
    expect(fake.attemptUpdates()).toEqual([
      expect.objectContaining({ id: 2, status: 'failed', diagnosis_code: 'timeout' }),
      expect.objectContaining({ id: 1, status: 'failed', diagnosis_code: 'timeout' }),
    ]);
  });
});

describe('agent submissions', () => {
  const saveReceipt = (name: string, args: Record<string, unknown>): DbResult =>
    name === 'finalize_receipt_import'
      ? {
          data: { status: 'saved', receipt_id: (args.p_receipt as { id: string }).id },
          error: null,
        }
      : { data: null, error: null };

  const amazonOrder = {
    store: 'Amazon',
    date: '2026-12-20',
    time: null,
    currency: 'EUR',
    total_orig: 1234.56,
    total_raw_text: 'Gesamtbetrag',
    article_count: null,
    merchant_order_id: '302-1234567-1234567',
    items: [
      {
        product_name: 'Notebook',
        qty: 1,
        unit_price_orig: 1234.56,
        printed_line_total_orig: 1234.56,
        product_url: 'https://www.amazon.de/dp/B000000001',
      },
    ],
  };
  const amazonEmail = [
    'From: Amazon.de <bestellbestaetigung@amazon.de>',
    'Subject: Bestellt: Notebook',
    '',
    'Bestellnr. 302-1234567-1234567',
    'Notebook | Menge: 1 | EUR 1.234,56',
    'Gesamtbetrag EUR 1.234,56',
  ].join('\n');

  async function submit(file: {
    storage_path: string;
    mime_type: string;
    manual_json: unknown;
    document?: string;
  }) {
    const { document, ...row } = file;
    const fake = createFakeDb({
      file: {
        id: 'file-1',
        force_receipt: false,
        parsed_json: null,
        agent_submitted_at: '2026-12-29T10:00:00Z',
        ...row,
      },
      ...(document === undefined ? {} : { document }),
      rpc: saveReceipt,
    });
    const providers = makeProviders();
    const result = await processJob(makeDeps(fake.db, providers), job);
    expect(providers.primaryParse).not.toHaveBeenCalled();
    expect(providers.fallbackParse).not.toHaveBeenCalled();
    expect(providers.fallbackChunk).not.toHaveBeenCalled();
    return { fake, result };
  }

  it.each([
    ['a scanned PDF from Drive', 'owner@example.com/drive/s/1.pdf', 'application/pdf'],
    ['a photo from Drive', 'owner@example.com/drive/s/1.jpg', 'image/jpeg'],
    ['a PDF mail attachment', 'owner@example.com/email/s/1.pdf', 'application/pdf'],
  ])('saves %s without calling any provider', async (_name, storage_path, mime_type) => {
    const { fake, result } = await submit({ storage_path, mime_type, manual_json: validReceipt });

    expect(result).toEqual({ id: 'file-1', status: 'saved' });
    expect(fake.download).not.toHaveBeenCalled();
    expect(fake.rpc).toHaveBeenCalledWith(
      'finalize_receipt_import',
      expect.objectContaining({
        p_receipt: expect.objectContaining({ store: 'Lidl', total_orig: 3 }) as unknown,
      }),
    );
    expect(fake.attemptInserts()).toContainEqual(
      expect.objectContaining({
        stage: 'manual_json',
        provider: null,
        settings: { source: 'agent_submission' },
      }),
    );
  });

  it.each([
    [
      'a total that does not add up',
      { ...validReceipt, total_orig: 4, total_raw_text: 'SUMME EUR 4,00' },
      'не збігається з підсумком',
    ],
    [
      'a row without evidence',
      { ...validReceipt, items: [{ ...validReceipt.items[0], raw_text: undefined }] },
      'бракує посилання на видимий рядок',
    ],
  ])('sends %s to review, still without a provider', async (_name, manual_json, message) => {
    const { fake, result } = await submit({
      storage_path: 'owner@example.com/drive/s/1.pdf',
      mime_type: 'application/pdf',
      manual_json,
    });

    expect(result).toEqual({ id: 'file-1', status: 'needs_review' });
    expect(fake.rpc.mock.calls.map((call) => call[0])).toEqual([
      'complete_manual_receipt_import_exception',
    ]);
    expect(fake.rpc.mock.calls[0]?.[1]?.p_error_message).toContain(message);
  });

  it('saves an Amazon order email whose text has the order number and total', async () => {
    const { fake, result } = await submit({
      storage_path: 'owner@example.com/email/s/1.txt',
      mime_type: 'text/plain',
      manual_json: amazonOrder,
      document: amazonEmail,
    });

    expect(result).toEqual({ id: 'file-1', status: 'saved' });
    const finalized = fake.rpc.mock.calls.find(
      (call) => call[0] === 'finalize_receipt_import',
    )?.[1];
    expect(finalized).toMatchObject({
      p_receipt: { store: 'Amazon', merchant_order_id: '302-1234567-1234567', total_orig: 1234.56 },
      p_items: [{ product_url: 'https://www.amazon.de/dp/B000000001' }],
    });
  });

  it.each([
    ['another order number', { document: amazonEmail.replace('302-1234567', '302-7654321') }],
    ['another total', { document: amazonEmail.replaceAll('1.234,56', '1.334,56') }],
    ['a scan instead of a mail text', { mime_type: 'application/pdf' }],
  ])('keeps the row evidence rule for an Amazon order with %s', async (_name, overrides) => {
    const { result } = await submit({
      storage_path: 'owner@example.com/email/s/1.txt',
      mime_type: 'text/plain',
      manual_json: amazonOrder,
      document: amazonEmail,
      ...overrides,
    });

    expect(result).toEqual({ id: 'file-1', status: 'needs_review' });
  });

  it('gives API output no structured-order exception for the same email', async () => {
    const fake = createFakeDb({
      file: {
        id: 'file-1',
        storage_path: 'owner@example.com/email/s/1.txt',
        mime_type: 'text/plain',
        force_receipt: false,
        manual_json: null,
        parsed_json: null,
      },
      document: amazonEmail,
      rpc: saveReceipt,
    });
    const providers = makeProviders();
    providers.primaryParse.mockResolvedValue({
      value: { ...amazonOrder, document_kind: 'receipt', classification_reason: '' } as never,
      trace,
    });

    const result = await processJob(makeDeps(fake.db, providers), job);

    expect(result.status).toBe('queued');
    expect(fake.rpc).not.toHaveBeenCalledWith('finalize_receipt_import', expect.anything());
  });

  it('retries a temporary failure with the same JSON instead of a provider', async () => {
    const fake = createFakeDb({
      file: {
        id: 'file-1',
        storage_path: 'owner@example.com/drive/s/1.pdf',
        mime_type: 'application/pdf',
        force_receipt: false,
        manual_json: validReceipt,
        parsed_json: null,
        agent_submitted_at: '2026-12-29T10:00:00Z',
      },
      rpc: (name) => ({
        data: null,
        error: name === 'finalize_receipt_import' ? { message: 'connection lost' } : null,
      }),
    });
    const providers = makeProviders();
    const deps = makeDeps(fake.db, providers);

    for (const read_count of [1, 2, 3]) await processJob(deps, { ...job, read_count });

    expect(providers.primaryParse).not.toHaveBeenCalled();
    expect(providers.fallbackParse).not.toHaveBeenCalled();
    expect(providers.fallbackChunk).not.toHaveBeenCalled();
    expect(
      fake.rpc.mock.calls.filter((call) => call[0] === 'record_receipt_import_failure'),
    ).toHaveLength(3);
  });
});
