// The Apps Script in tools/gmail-receipt-sync runs only at Google, so its logic
// is exercised here with fake Google services, next to the endpoint it calls.

import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler, type IngestDeps } from './handler.ts';

const CODE = readFileSync(
  new URL('../../../tools/gmail-receipt-sync/Code.gs', import.meta.url),
  'utf8',
);
const MANIFEST = JSON.parse(
  readFileSync(
    new URL('../../../tools/gmail-receipt-sync/appsscript.json', import.meta.url),
    'utf8',
  ),
) as { oauthScopes: string[] };

const MINUTE = 60_000;
const NOW = Date.parse('2026-12-29T12:00:00Z');
const FOLDER = 'receiptsFolder00';
const PRODUCTS_FOLDER = 'productsFolder00';

type DriveFile = {
  id: string;
  name: string;
  size?: string;
  createdTime: string;
  modifiedTime: string;
  sha256Checksum?: string;
};
type IngestBody = Record<string, unknown> & { op: string };
type Answer = { status: number; body: unknown };

function driveFile(id: string, overrides: Partial<DriveFile> = {}): DriveFile {
  return {
    id,
    name: `${id}.pdf`,
    size: '5',
    createdTime: '2026-12-29T11:00:00.000Z',
    modifiedTime: '2026-12-29T11:00:00.000Z',
    sha256Checksum: 'a'.repeat(64),
    ...overrides,
  };
}

/** A Google account with the script installed, and a server that remembers what it got. */
function createAccount(properties: Record<string, string> = {}) {
  const google = {
    labelled: [] as string[],
    byQuery: {} as Record<string, string[]>,
    drive: {} as Record<string, DriveFile[]>,
    drivePageSize: 100,
    locked: false,
  };
  const requests: IngestBody[] = [];
  const known = new Set<string>();
  const server = {
    answer: (body: IngestBody): Answer => {
      if (body.op === 'pending') {
        const ids = body.message_ids as string[];
        return { status: 200, body: { wanted: ids.filter((id) => !known.has(id)) } };
      }
      if (body.op === 'drive_pending') {
        const files = body.files as { id: string; revision: string }[];
        const wanted = files.filter((file) => !known.has(`${file.id} ${file.revision}`));
        return { status: 200, body: { wanted: wanted.map((file) => file.id) } };
      }
      known.add(
        body.op === 'ingest'
          ? String(body.message_id)
          : `${String(body.file_id)} ${String(body.revision)}`,
      );
      return { status: 200, body: { status: 'imported', reason: null } };
    },
  };
  const cache = new Map<string, string>();
  const triggers: { minutes: number }[] = [];
  const listMessages = vi.fn((_user: string, options: { labelIds?: string[]; q?: string }) => ({
    messages: (options.labelIds ? google.labelled : (google.byQuery[options.q ?? ''] ?? [])).map(
      (id) => ({ id }),
    ),
  }));
  // Like Drive: newest first, in pages, and a page token only when it is asked for.
  const listFiles = vi.fn((options: { q: string; fields: string; pageToken?: string }) => {
    const folder = /^'([^']+)' in parents/.exec(options.q)?.[1] ?? '';
    const files = [...(google.drive[folder] ?? [])].sort((a, b) =>
      b.createdTime.localeCompare(a.createdTime),
    );
    const start = Number(options.pageToken ?? 0);
    const end = start + google.drivePageSize;
    return {
      files: files.slice(start, end),
      ...(end < files.length && /(^|,)nextPageToken(,|$)/.test(options.fields)
        ? { nextPageToken: String(end) }
        : {}),
    };
  });
  const getBytes = vi.fn((_id: string) => [37, 80, 68, 70, 45]);

  const warn = vi.fn();
  const context = createContext({
    Date,
    console: { log: vi.fn(), warn, error: vi.fn() },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (name: string) =>
          ({
            INGEST_URL: 'https://ref.supabase.co/functions/v1/ingest-email-receipts',
            INGEST_TOKEN: 'fte_' + 'A'.repeat(43),
            ...properties,
          })[name] ?? null,
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (key: string) => cache.get(key) ?? null,
        put: (key: string, value: string) => void cache.set(key, value),
        removeAll: (keys: string[]) => keys.forEach((key) => cache.delete(key)),
      }),
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => !google.locked, releaseLock: () => undefined }),
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      newTrigger: () => ({
        timeBased: () => ({
          everyMinutes: (minutes: number) => ({ create: () => triggers.push({ minutes }) }),
        }),
      }),
    },
    Gmail: {
      Users: {
        Labels: { list: () => ({ labels: [{ id: 'L1', name: 'Різні чеки' }] }) },
        Messages: {
          list: listMessages,
          get: (_user: string, id: string) => ({ id, internalDate: String(NOW), raw: 'cmF3' }),
        },
      },
    },
    Drive: { Files: { list: listFiles } },
    DriveApp: {
      getFileById: (id: string) => ({ getBlob: () => ({ getBytes: () => getBytes(id) }) }),
    },
    Utilities: {
      base64Encode: (bytes: number[]) => btoa(String.fromCharCode(...bytes)),
      base64EncodeWebSafe: (bytes: number[]) => btoa(String.fromCharCode(...bytes)),
    },
    UrlFetchApp: {
      fetch: (_url: string, options: { payload: string }) => {
        const body = JSON.parse(options.payload) as IngestBody;
        requests.push(body);
        const answer = server.answer(body);
        return {
          getResponseCode: () => answer.status,
          getContentText: () => JSON.stringify(answer.body),
        };
      },
    },
  });
  runInContext(CODE, context);
  const run = (name = 'syncReceipts') => {
    requests.length = 0;
    runInContext(`${name}()`, context);
    return requests.map((request) => request.op);
  };
  return {
    google,
    server,
    requests,
    known,
    triggers,
    warn,
    listMessages,
    listFiles,
    getBytes,
    run,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  return () => vi.useRealTimers();
});

describe('Apps Script sync', () => {
  it('asks only for read-only access to Gmail and Drive', () => {
    expect(MANIFEST.oauthScopes).toEqual([
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/script.external_request',
      'https://www.googleapis.com/auth/script.scriptapp',
    ]);
  });

  it('keeps a Gmail-only setup working without touching Drive', () => {
    const account = createAccount();
    account.google.labelled = ['m1', 'm2'];

    expect(account.run()).toEqual(['pending', 'ingest', 'ingest']);
    expect(account.requests[1]).toEqual({
      op: 'ingest',
      message_id: 'm1',
      internal_date: NOW,
      raw: 'cmF3',
    });
    expect(account.listFiles).not.toHaveBeenCalled();
  });

  it('does not contact the server while there is nothing new', () => {
    const account = createAccount({ DRIVE_RECEIPTS_FOLDER_ID: FOLDER });
    account.google.labelled = ['m1'];
    account.google.drive[FOLDER] = [driveFile('f1')];
    account.run();

    for (let run = 1; run <= 11; run += 1) {
      vi.setSystemTime(NOW + run * 5 * MINUTE);
      expect(account.run()).toEqual([]);
    }
    account.google.labelled = ['m2', 'm1'];
    expect(account.run()).toEqual(['pending', 'ingest']);
    expect(account.requests[1]?.message_id).toBe('m2');
  });

  it('asks again within an hour, so «Повторити» in the app takes effect', () => {
    const account = createAccount();
    account.google.labelled = ['m1'];
    account.run();
    account.known.delete('m1');

    vi.setSystemTime(NOW + 55 * MINUTE);
    expect(account.run()).toEqual([]);
    vi.setSystemTime(NOW + 60 * MINUTE);
    expect(account.run()).toEqual(['pending', 'ingest']);
  });

  it('adds the messages of the extra query to those of the label, once each', () => {
    const account = createAccount({
      GMAIL_EXTRA_QUERY: 'from:rewe.de has:attachment',
      START_DATE: '2026-12-01',
    });
    account.google.labelled = ['m1', 'm2'];
    account.google.byQuery['(from:rewe.de has:attachment) after:2026/12/01'] = ['m2', 'm3'];

    account.run();
    expect(account.requests[0]).toEqual({ op: 'pending', message_ids: ['m1', 'm2', 'm3'] });
  });

  it('sends receipts and product labels of the two folders with their own ops', () => {
    const account = createAccount({
      DRIVE_RECEIPTS_FOLDER_ID: `https://drive.google.com/drive/folders/${FOLDER}?usp=sharing`,
      DRIVE_PRODUCTS_FOLDER_ID: PRODUCTS_FOLDER,
    });
    account.google.drive[FOLDER] = [driveFile('f1')];
    account.google.drive[PRODUCTS_FOLDER] = [driveFile('p1', { name: 'Етикетка.jpg' })];

    expect(account.run()).toEqual([
      'drive_pending',
      'ingest_drive_receipt',
      'drive_pending',
      'ingest_drive_product',
    ]);
    expect(account.requests[1]).toEqual({
      op: 'ingest_drive_receipt',
      file_id: 'f1',
      revision: 'a'.repeat(64),
      name: 'f1.pdf',
      created_at: Date.parse('2026-12-29T11:00:00Z'),
      byte_size: 5,
      content: btoa('%PDF-'),
    });
  });

  it('sends the files of a folder in the order they were created', () => {
    const account = createAccount({ DRIVE_PRODUCTS_FOLDER_ID: PRODUCTS_FOLDER });
    account.google.drive[PRODUCTS_FOLDER] = [
      driveFile('third', { createdTime: '2026-12-29T11:02:00.000Z' }),
      driveFile('second-b', { name: 'IMG_2.jpg', createdTime: '2026-12-29T11:01:00.000Z' }),
      driveFile('second-a', { name: 'IMG_1.jpg', createdTime: '2026-12-29T11:01:00.000Z' }),
      driveFile('first', { createdTime: '2026-12-29T11:00:00.000Z' }),
    ];
    account.run();
    expect(account.requests.slice(1).map((request) => request.file_id)).toEqual([
      'first',
      'second-a',
      'second-b',
      'third',
    ]);
  });

  it('lists every page of a folder, up to the 500 newest files', () => {
    const account = createAccount({ DRIVE_RECEIPTS_FOLDER_ID: FOLDER });
    account.google.drive[FOLDER] = Array.from({ length: 620 }, (_, index) =>
      driveFile(`f${String(index)}`, {
        createdTime: new Date(NOW - (index + 2) * MINUTE).toISOString(),
      }),
    );
    account.server.answer = () => ({ status: 200, body: { wanted: [] } });
    account.run();

    const files = account.requests[0]?.files as { id: string; created_at: number }[];
    expect(files).toHaveLength(500);
    expect(files[0]?.id).toBe('f499');
    expect(files.at(-1)).toEqual({
      id: 'f0',
      revision: 'a'.repeat(64),
      created_at: NOW - 2 * MINUTE,
    });
    expect(account.listFiles).toHaveBeenCalledTimes(5);
  });

  it('waits for an upload to settle and ignores folders, shortcuts and Google Docs', () => {
    const account = createAccount({ DRIVE_RECEIPTS_FOLDER_ID: FOLDER });
    const document = driveFile('doc');
    delete document.sha256Checksum;
    account.google.drive[FOLDER] = [
      document,
      driveFile('empty', { size: '0' }),
      driveFile('fresh', { modifiedTime: new Date(NOW - 20_000).toISOString() }),
    ];
    expect(account.run()).toEqual([]);

    vi.setSystemTime(NOW + 5 * MINUTE);
    expect(account.run()).toEqual(['drive_pending', 'ingest_drive_receipt']);
    expect(account.requests[1]?.file_id).toBe('fresh');
  });

  it('sends a file again when its content was replaced under the same id', () => {
    const account = createAccount({ DRIVE_RECEIPTS_FOLDER_ID: FOLDER });
    account.google.drive[FOLDER] = [driveFile('f1')];
    account.run();

    account.google.drive[FOLDER] = [driveFile('f1', { name: 'renamed.pdf' })];
    vi.setSystemTime(NOW + 5 * MINUTE);
    expect(account.run()).toEqual([]);

    account.google.drive[FOLDER] = [driveFile('f1', { sha256Checksum: 'b'.repeat(64) })];
    vi.setSystemTime(NOW + 10 * MINUTE);
    expect(account.run()).toEqual(['drive_pending', 'ingest_drive_receipt']);
  });

  it('does not send a file whose size changed while it was being read', () => {
    const account = createAccount({ DRIVE_RECEIPTS_FOLDER_ID: FOLDER });
    account.google.drive[FOLDER] = [driveFile('f1', { size: '9' })];
    expect(account.run()).toEqual(['drive_pending']);
    expect(account.known.size).toBe(0);
  });

  it('reports an oversized file without downloading it', () => {
    const account = createAccount({ DRIVE_RECEIPTS_FOLDER_ID: FOLDER });
    account.google.drive[FOLDER] = [driveFile('big', { size: String(11 * 1024 * 1024) })];
    account.run();
    expect(account.requests[1]).not.toHaveProperty('content');
    expect(account.getBytes).not.toHaveBeenCalled();
  });

  it('pauses only the source whose daily limit is reached', () => {
    const account = createAccount({ DRIVE_RECEIPTS_FOLDER_ID: FOLDER });
    account.google.labelled = ['m1', 'm2'];
    account.google.drive[FOLDER] = [driveFile('f1')];
    const { answer } = account.server;
    account.server.answer = (body) =>
      body.op === 'ingest'
        ? { status: 429, body: { error: 'Limit reached: 500 MiB stored' } }
        : answer(body);

    expect(account.run()).toEqual(['pending', 'ingest', 'drive_pending', 'ingest_drive_receipt']);
    expect(account.warn).toHaveBeenCalledWith(
      expect.stringMatching(/^gmail: .*Limit reached: 500 MiB stored.* The rest waits\.$/),
    );
    vi.setSystemTime(NOW + 5 * MINUTE);
    expect(account.run()).toEqual([]);
  });

  it('retries a failed document after a pause and sends the others meanwhile', () => {
    const account = createAccount();
    account.google.labelled = ['bad', 'good'];
    const { answer } = account.server;
    account.server.answer = (body) =>
      body.message_id === 'bad' ? { status: 500, body: {} } : answer(body);

    expect(account.run()).toEqual(['pending', 'ingest', 'ingest']);
    vi.setSystemTime(NOW + 5 * MINUTE);
    expect(account.run()).toEqual([]);
    account.server.answer = answer;
    vi.setSystemTime(NOW + 15 * MINUTE);
    expect(account.run()).toEqual(['pending', 'ingest']);
  });

  it('still syncs Drive when the Gmail label is missing, and fails the run visibly', () => {
    const account = createAccount({ GMAIL_LABEL: 'Нема', DRIVE_RECEIPTS_FOLDER_ID: FOLDER });
    account.google.drive[FOLDER] = [driveFile('f1')];
    expect(() => account.run()).toThrow(/gmail: Gmail label not found/);
    expect(account.requests.map((request) => request.op)).toContain('ingest_drive_receipt');
  });

  it('waits 15 minutes when the server does not answer, unless it is installed again', () => {
    const account = createAccount();
    account.google.labelled = ['m1'];
    const { answer } = account.server;
    account.server.answer = () => ({ status: 503, body: {} });
    expect(() => account.run()).toThrow(/gmail: Finance Tracker answered 503/);

    account.server.answer = answer;
    vi.setSystemTime(NOW + 5 * MINUTE);
    expect(account.run()).toEqual([]);
    expect(account.run('install')).toEqual(['pending', 'ingest']);
  });

  it('does nothing while another run holds the lock', () => {
    const account = createAccount();
    account.google.labelled = ['m1'];
    account.google.locked = true;
    expect(account.run()).toEqual([]);
    expect(account.listMessages).not.toHaveBeenCalled();
  });

  it('installs a 5-minute trigger and forgets what it remembered', () => {
    const account = createAccount();
    account.google.labelled = ['m1'];
    account.run();
    expect(account.run('install')).toEqual(['pending']);
    expect(account.triggers).toEqual([{ minutes: 5 }]);
  });

  it('sends bodies that the real endpoint accepts', async () => {
    const account = createAccount({
      DRIVE_RECEIPTS_FOLDER_ID: FOLDER,
      DRIVE_PRODUCTS_FOLDER_ID: PRODUCTS_FOLDER,
    });
    account.google.labelled = ['m1'];
    account.google.drive[FOLDER] = [driveFile('f1')];
    account.google.drive[PRODUCTS_FOLDER] = [driveFile('p1')];
    account.run();
    const lookup = { eq: () => lookup, in: () => Promise.resolve({ data: [], error: null }) };
    const handler = createHandler({
      db: {
        rpc: (name: string) =>
          Promise.resolve({
            data:
              name === 'authenticate_email_import_source'
                ? [
                    {
                      id: 's',
                      owner_email: 'owner@example.com',
                      allowed_sender_domains: ['rewe.de'],
                      import_after: '2026-12-01T00:00:00Z',
                    },
                  ]
                : { status: 'registered', stored: true, files: [] },
            error: null,
          }),
        from: () => ({ select: () => lookup }),
        storage: {
          from: () => ({ upload: () => Promise.resolve({ error: null }) }),
        },
      } as unknown as IngestDeps['db'],
      newId: () => '01ID0000000000000000000000',
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });

    expect(account.requests).toHaveLength(6);
    for (const body of account.requests) {
      const response = await handler(
        new Request('https://example.test', {
          method: 'POST',
          headers: { Authorization: 'Bearer fte_' + 'A'.repeat(43) },
          body: JSON.stringify(body),
        }),
      );
      expect({ op: body.op, status: response.status }).toEqual({ op: body.op, status: 200 });
    }
  });
});
