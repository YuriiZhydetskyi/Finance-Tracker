import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHandler } from '../../supabase/functions/agent-api/handler.ts';
import {
  fakeDeps,
  importFile,
  receipt,
  RUN_ID,
  TOKEN,
} from '../../supabase/functions/agent-api/testing.ts';
// @ts-expect-error the CLI is plain JavaScript, so that it runs without a build
import { main } from './lib/cli.mjs';
// @ts-expect-error see above
import { relaunchPlan } from './lib/runtime.mjs';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const run = main as (argv: string[], io: object) => Promise<number>;

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'ft-agent-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

/** The CLI talking to the real handler over a fake database: both ends of the contract. */
async function ft(
  argv: string[],
  options: { fake?: ReturnType<typeof fakeDeps>; fetch?: Fetch; env?: object } = {},
) {
  const handler = createHandler((options.fake ?? fakeDeps()).deps);
  const fetchStub: Fetch = (url, init) => handler(new Request(url, init));
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, {
    env: {
      FT_AGENT_URL: 'https://app.test/functions/v1/agent-api',
      FT_AGENT_TOKEN: TOKEN,
      ...options.env,
    },
    fetch: options.fetch ?? fetchStub,
    sleep: () => Promise.resolve(),
    out: (text: string) => out.push(text),
    err: (text: string) => err.push(text),
  });
  const printed = [...out, ...err].join('\n');
  return { code, printed, json: () => JSON.parse(printed) as Record<string, unknown> };
}

const file = async (name: string, content: unknown) => {
  const target = path.join(directory, name);
  await writeFile(target, typeof content === 'string' ? content : JSON.stringify(content));
  return target;
};

describe('help and usage', () => {
  it('lists every command and explains one', async () => {
    const { code, printed } = await ft([]);
    expect(code).toBe(0);
    for (const name of ['ft start', 'ft receipts submit', 'ft cards save', 'ft photos request']) {
      expect(printed).toContain(name);
    }
    expect((await ft(['help', 'cards', 'save'])).printed).toContain('"kept"');
  });

  it.each([
    [['fly'], 'Unknown command'],
    [['receipts', 'next'], 'Missing --out'],
    [['receipts', 'submit', 'f1'], 'Wrong number of arguments'],
    [['cards', 'save', 'x.json', '--source', 'web', '--force'], '--force'],
    [['products', '--limit', 'many'], 'whole number'],
    [['products', '--todo', 'everything'], 'todo must be one of'],
  ])('refuses %j', async (argv, message) => {
    const { code, json } = await ft(argv);
    expect(code).toBe(1);
    expect(JSON.stringify(json())).toContain(message);
  });

  it('names the missing setting, and never sends the token over plain http', async () => {
    expect((await ft(['work'], { env: { FT_AGENT_URL: '' } })).json().error).toMatchObject({
      code: 'no_url',
    });
    const plain = await ft(['work'], { env: { FT_AGENT_URL: 'http://app.test/x' } });
    expect(plain.json().error).toMatchObject({ message: expect.stringContaining('https://') });
  });
});

describe('the run', () => {
  it('stops a shell chain when another run is busy', async () => {
    const fake = fakeDeps({
      rpcs: { start_agent_run: () => ({ busy: true, run_id: RUN_ID }) },
    });
    const { code, json } = await ft(['start'], { fake });
    expect(code).toBe(3);
    expect(json().busy).toBe(true);
  });

  it('repeats a start with the same run id after a lost reply', async () => {
    const seen: string[] = [];
    let attempt = 0;
    const flaky: Fetch = (_url, init) => {
      seen.push((JSON.parse(String(init!.body)) as { run_id: string }).run_id);
      attempt += 1;
      if (attempt === 1) return Promise.reject(new TypeError('fetch failed'));
      return Promise.resolve(Response.json({ ok: true, busy: false, run_id: seen[0], work: {} }));
    };
    expect((await ft(['start'], { fetch: flaky })).code).toBe(0);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(seen[1]).toBe(seen[0]);
  });

  it('gives up on a dead network with a hint, and does not repeat a refusal', async () => {
    let attempts = 0;
    const dead: Fetch = () => {
      attempts += 1;
      return Promise.reject(new TypeError('fetch failed'));
    };
    const { code, json } = await ft(['work'], { fetch: dead });
    expect([code, attempts]).toEqual([1, 3]);
    expect(json().error).toMatchObject({ code: 'network', next: expect.any(String) });

    let refused = 0;
    await ft(['work'], {
      fetch: () => {
        refused += 1;
        return Promise.resolve(
          Response.json({ ok: false, error: { code: 'x', message: 'y' } }, { status: 409 }),
        );
      },
    });
    expect(refused).toBe(1);
  });
});

describe('the token', () => {
  it('is left to the cloud proxy when the session has none', async () => {
    const headers: (string | null)[] = [];
    const fake = fakeDeps({ rpcs: { agent_work_summary: () => ({ receipts_waiting: 0 }) } });
    const handler = createHandler(fake.deps);
    const proxy: Fetch = (url, init) => {
      const request = new Request(url, init);
      headers.push(request.headers.get('Authorization'));
      request.headers.set('Authorization', `Bearer ${TOKEN}`);
      return handler(request);
    };
    const { code } = await ft(['work'], { fetch: proxy, env: { FT_AGENT_TOKEN: undefined } });
    expect([code, headers]).toEqual([0, [null]]);
  });

  it('names both ways to provide it when the door says 401', async () => {
    for (const token of [undefined, 'fta_wrong']) {
      const { code, json } = await ft(['work'], { env: { FT_AGENT_TOKEN: token } });
      expect(code).toBe(1);
      expect(json().error).toMatchObject({
        code: 'unauthorized',
        next: expect.stringMatching(/network secret.*FT_AGENT_TOKEN/s) as string,
      });
    }
  });
});

describe('receipts', () => {
  const fake = () =>
    fakeDeps({
      rpcs: {
        list_agent_receipt_files: () => [
          { file_id: 'f1', source_kind: 'email', original_filename: '../../evil.sh' },
        ],
        agent_import_files: () => [importFile({ original_filename: '../../evil.sh' })],
        agent_submit_receipt: () => null,
      },
      files: { 'receipts/someone/imports/f1.pdf': 'file content' },
    });

  it('downloads waiting files under their id, not under a foreign name', async () => {
    const { code, json } = await ft(['receipts', 'next', '--out', directory], { fake: fake() });
    expect(code).toBe(0);
    const [saved] = json().files as { path: string }[];
    expect(saved!.path).toBe(path.join(directory, 'f1.pdf'));
    expect(await readFile(saved!.path, 'utf8')).toBe('file content');
  });

  it('checks before sending', async () => {
    const good = await file('good.json', receipt());
    const bad = await file('bad.json', receipt({ total_orig: 7.23, total_raw_text: 'SUMME 7,23' }));
    expect((await ft(['receipts', 'check', good])).json()).toMatchObject({ adds_up: true });

    const deps = fake();
    const refused = await ft(['receipts', 'submit', 'f1', bad], { fake: deps });
    expect(refused.code).toBe(1);
    expect(JSON.stringify(refused.json().problems)).toContain('1.00 is missing');
    expect(deps.calls).toEqual([]);

    expect((await ft(['receipts', 'submit', 'f1', good], { fake: deps })).code).toBe(0);
    const forReview = await ft(['receipts', 'submit', 'f1', bad, '--for-review'], { fake: deps });
    expect(forReview.json()).toMatchObject({ status: 'queued', for_review: true });
    expect(deps.argsOf('agent_submit_receipt')).toHaveLength(2);
  });

  it('checks categories against a saved reference', async () => {
    const reference = path.join(directory, 'reference.json');
    expect((await ft(['reference', '--out', reference])).json()).toMatchObject({
      path: reference,
      families_count: 2,
    });
    const wrong = receipt();
    (wrong.items as Record<string, unknown>[])[0]!.category_suggestion = 'Sweets';
    const { code, printed } = await ft([
      'receipts',
      'check',
      await file('r.json', wrong),
      '--reference',
      reference,
    ]);
    expect(code).toBe(1);
    expect(printed).toContain('Sweets');
  });

  it('points at broken JSON', async () => {
    const { json } = await ft(['receipts', 'check', await file('x.json', '{"a": }')]);
    expect(json().error).toMatchObject({ code: 'file', message: expect.stringContaining('JSON') });
  });
});

describe('cards', () => {
  const card = { name: 'Butterkeks 200 g', category: 'Солодке', product_url: 'https://s.test/k' };
  const saved = { card_id: 'c1', action: 'created', linked: [], filled: [] };
  const fake = () =>
    fakeDeps({
      rpcs: {
        match_agent_card: () => ({ card: null, possible: [] }),
        save_agent_card: () => saved,
      },
    });

  it('saves one card under a default batch of the day', async () => {
    const deps = fake();
    const target = await file('card.json', card);
    const { code } = await ft(['cards', 'save', target, '--source', 'web', '--link', 'p1, p2'], {
      fake: deps,
    });
    expect(code).toBe(0);
    expect(deps.argsOf('save_agent_card')[0]).toMatchObject({
      p_batch: expect.stringMatching(/^web-\d{4}-\d{2}-\d{2}$/),
      p_link_product_ids: ['p1', 'p2'],
    });
  });

  it('goes on after a bad card in a list and reports it', async () => {
    const target = await file('cards.json', [{ card: { ...card, category: 'Nope' } }, { card }]);
    const { code, json } = await ft(['cards', 'save', target, '--source', 'web'], { fake: fake() });
    expect(code).toBe(1);
    expect(json()).toMatchObject({ saved: 1, failed: 1 });
    expect(JSON.stringify(json().results)).toContain('invalid_card');
  });

  it('groups cards under the batch the cards were saved in', async () => {
    const deps = fakeDeps({ rpcs: { group_agent_cards: () => ({ added: ['c1', 'c2'] }) } });
    const { code } = await ft(['cards', 'group', 'p1', 'c1', 'c2'], { fake: deps });
    expect(code).toBe(0);
    expect(deps.argsOf('group_agent_cards')[0]).toEqual({
      p_product_id: 'p1',
      p_card_ids: ['c1', 'c2'],
      p_batch: expect.stringMatching(/^web-\d{4}-\d{2}-\d{2}$/),
      p_dry_run: false,
    });
    expect((await ft(['cards', 'group', 'p1'])).code).toBe(1);
  });

  it('attaches either an inbox file or a file from disk', async () => {
    const { code } = await ft(['cards', 'photo', 'c1', '--kind', 'front']);
    expect(code).toBe(1);
  });
});

describe('the process', () => {
  it('restarts Node once for the proxy, its certificate and TypeScript', () => {
    const CA = '/root/.ccr/ca-bundle.crt';
    type Plan = { flags: string[]; env: Record<string, string> } | null;
    const plan = (env: object, version: string, typescript: unknown = 'strip', files = [CA]) =>
      relaunchPlan(env, version, typescript, (file: string) => files.includes(file)) as Plan;
    const proxy = { HTTPS_PROXY: 'http://proxy' };
    expect(plan({}, '24.22.1')).toBeNull();
    expect(plan(proxy, '22.22.0')?.env).toEqual({
      NODE_USE_ENV_PROXY: '1',
      NODE_EXTRA_CA_CERTS: CA,
      FT_AGENT_RELAUNCHED: '1',
    });
    expect(plan(proxy, '24.15.0', 'strip', [])?.env).not.toHaveProperty('NODE_EXTRA_CA_CERTS');
    expect(
      plan({ ...proxy, NODE_USE_ENV_PROXY: '1', NODE_EXTRA_CA_CERTS: '/own.crt' }, '24.15.0'),
    ).toBeNull();
    expect(plan(proxy, '22.20.0', 'strip', [])).toBeNull();
    expect(plan({}, '22.10.0', false)?.flags).toEqual(['--experimental-strip-types']);
    expect(plan({ ...proxy, FT_AGENT_RELAUNCHED: '1' }, '22.22.0', false)).toBeNull();
  });

  // Plain Node, no bundler: this is how the cloud run starts it, and the only test
  // that notices syntax in the shared TypeScript that Node cannot strip.
  it('runs the receipt check in a bare Node process', async () => {
    const script = fileURLToPath(new URL('./ft.mjs', import.meta.url));
    const target = await file('good.json', receipt());
    const { stdout } = await promisify(execFile)(process.execPath, [
      script,
      'receipts',
      'check',
      target,
    ]);
    expect(JSON.parse(stdout)).toMatchObject({ adds_up: true, rows_total: 6.23 });
  });
});
