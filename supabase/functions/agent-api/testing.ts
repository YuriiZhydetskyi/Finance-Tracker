// Shared by handler.test.ts and tools/agent/cli.test.ts: the function over a fake database.

import { type AgentDeps } from './context.ts';

export const TOKEN = 'fta_' + 'A'.repeat(43);
export const RUN_ID = '01RAN000000000000000000000';
export const OWNER = 'owner@example.com';

type Result = { data: unknown; error: { code?: string; message: string } | null };
type Rpc = (args: Record<string, unknown>) => unknown;

export class DbFailure {
  constructor(
    readonly code: string,
    readonly message: string,
  ) {}
}

const TABLES: Record<string, Record<string, unknown>[]> = {
  categories: [{ name: 'Молочка' }, { name: 'Pfand' }, { name: 'Солодке' }],
  product_families: [
    { id: 'milk', name_de: 'Milch', name_uk: 'Молоко' },
    { id: 'cookies', name_de: 'Kekse', name_uk: 'Печиво' },
  ],
  product_variants: [
    { id: 'whole_milk', family_id: 'milk', name_de: 'Vollmilch', name_uk: 'Незбиране' },
  ],
  store_name_registry: [{ canonical_name: 'Shop A' }],
  store_name_patterns: [{ canonical_name: 'Shop B' }],
  packaged_product_photos: [],
  packaging_inbox_files: [],
};

/** Ascending, empty values last, as Postgres sorts. */
function compareRows(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  columns: string[],
): number {
  for (const column of columns) {
    const [left, right] = [a[column] ?? null, b[column] ?? null];
    if (left === right) continue;
    if (left === null) return 1;
    if (right === null) return -1;
    return left < right ? -1 : 1;
  }
  return 0;
}

export function fakeDeps(
  options: {
    rpcs?: Record<string, Rpc>;
    tables?: Record<string, Record<string, unknown>[] | DbFailure>;
    token?: { id: string; owner_email: string; run_id: string | null } | null;
    /** Stored files by `bucket/path`. */
    files?: Record<string, string>;
  } = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const uploads: { bucket: string; path: string; type: string }[] = [];
  const copies: [from: string, to: string][] = [];
  const removed: string[] = [];
  const logs: unknown[][] = [];
  const token =
    options.token === undefined
      ? { id: '01TOKEN0000000000000000000', owner_email: OWNER, run_id: RUN_ID }
      : options.token;

  const rpcs: Record<string, Rpc> = {
    authenticate_agent_token: () => (token ? [token] : []),
    ...options.rpcs,
  };
  const tables = { ...TABLES, ...options.tables };

  const query = (table: string) => {
    const filters: [string, unknown][] = [];
    const orders: string[] = [];
    const chain = {
      select: () => chain,
      order: (column: string) => {
        orders.push(column);
        return chain;
      },
      limit: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      },
      then: (resolve: (result: Result) => unknown) => {
        const source = tables[table];
        return Promise.resolve(
          source instanceof DbFailure
            ? { data: null, error: source }
            : {
                data: (source ?? [])
                  .filter((row) => filters.every(([column, value]) => row[column] === value))
                  .sort((a, b) => compareRows(a, b, orders)),
                error: null,
              },
        ).then(resolve);
      },
    };
    return chain;
  };

  let counter = 0;
  const deps: AgentDeps = {
    db: {
      rpc(name: string, args: Record<string, unknown> = {}): Promise<Result> {
        calls.push({ name, args });
        const implementation = rpcs[name];
        if (!implementation) {
          return Promise.resolve({
            data: null,
            error: { code: 'PGRST202', message: `Could not find the function public.${name}` },
          });
        }
        const data = implementation(args);
        return Promise.resolve(
          data instanceof DbFailure ? { data: null, error: data } : { data, error: null },
        );
      },
      from: query,
      storage: {
        from: (bucket: string) => ({
          download: (path: string) => {
            const content = (options.files ?? {})[`${bucket}/${path}`];
            return Promise.resolve(
              content == null
                ? { data: null, error: { message: 'Object not found' } }
                : { data: new Blob([content]), error: null },
            );
          },
          upload: (path: string, _bytes: Uint8Array, upload: { contentType: string }) => {
            uploads.push({ bucket, path, type: upload.contentType });
            return Promise.resolve({ data: {}, error: null });
          },
          copy: (from: string, to: string) => {
            const repeated = copies.some(([, target]) => target === to);
            copies.push([from, to]);
            return Promise.resolve({
              data: null,
              error: repeated ? { message: 'The resource already exists' } : null,
            });
          },
          remove: (paths: string[]) => {
            removed.push(...paths);
            return Promise.resolve({ data: [], error: null });
          },
        }),
      },
    } as unknown as AgentDeps['db'],
    newId: () => `01ID${String((counter += 1)).padStart(22, '0')}`,
    log: {
      info: (...entry: unknown[]) => void logs.push(entry),
      warn: (...entry: unknown[]) => void logs.push(entry),
      error: (...entry: unknown[]) => void logs.push(entry),
    },
  };
  const argsOf = (name: string) => calls.filter((call) => call.name === name).map((c) => c.args);
  return { deps, calls, argsOf, uploads, copies, removed, logs };
}

export function importFile(overrides: Record<string, unknown> = {}) {
  return {
    file_id: 'f1',
    status: 'awaiting_agent',
    original_filename: 'scan.pdf',
    mime_type: 'application/pdf',
    size_bytes: 10,
    storage_path: 'someone/imports/f1.pdf',
    document_kind: null,
    exception_kind: null,
    error_message: null,
    receipt_id: null,
    duplicate_receipt_id: null,
    agent_submitted_at: null,
    created_at: '2026-12-29T10:00:00Z',
    // The rule itself is SQL (agent_import_file_open) and tested there.
    open_to_agent: (overrides.status ?? 'awaiting_agent') === 'awaiting_agent',
    manual_json: null,
    reference: null,
    ...overrides,
  };
}

function row(
  ordinal: number,
  name: string,
  price: number,
  overrides: Record<string, unknown> = {},
) {
  return {
    product_name: name,
    qty: 1,
    unit_price_orig: price,
    discount_orig: 0,
    category_suggestion: 'Солодке',
    product_family_id: null,
    product_variant_id: null,
    source_ordinal: ordinal,
    raw_text: `${name} ${price.toFixed(2).replace('.', ',')}`,
    row_kind: 'item',
    qty_evidence: 'implicit_one',
    printed_line_total_orig: price,
    ...overrides,
  };
}

/** An invented receipt that adds up: two products, a deposit and a weighed row. */
export function receipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    document_kind: 'receipt',
    store: 'Shop A',
    store_address: null,
    date: '2026-12-28',
    fiscal_time: '18:05',
    fiscal_time_raw_text: '28.12.2026 18:05',
    currency: 'EUR',
    total_orig: 6.23,
    total_raw_text: 'SUMME EUR 6,23',
    article_count: null,
    article_count_raw_text: null,
    items: [
      row(1, 'Butterkeks', 1.99),
      row(2, 'Limonade', 2.5),
      row(3, 'Pfand', 0.25, { row_kind: 'deposit', category_suggestion: 'Pfand' }),
      row(4, 'Bananen', 1.99, {
        qty: 0.748,
        raw_text: 'Bananen 0,748 kg x 1,99 EUR/kg 1,49',
        qty_evidence: 'weight_or_volume',
        printed_line_total_orig: 1.49,
      }),
    ],
    ...overrides,
  };
}

/** An invented Amazon order mail: values, but no printed rows to quote. */
export function orderReceipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    document_kind: 'receipt',
    store: 'Amazon',
    date: '2026-12-28',
    payment_time: '18:05',
    payment_time_raw_text: 'Date: 2026-12-28 18:05',
    currency: 'EUR',
    total_orig: 1234.56,
    total_raw_text: 'Gesamtsumme 1.234,56 EUR',
    article_count: null,
    merchant_order_id: '123-1234567-1234567',
    items: [
      {
        product_name: 'Butterkeks 200 g',
        qty: 1,
        unit_price_orig: 1234.56,
        printed_line_total_orig: 1234.56,
        category_suggestion: 'Солодке',
      },
    ],
    ...overrides,
  };
}
