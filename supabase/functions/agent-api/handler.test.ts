import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../_shared/encoding.ts';
import { createHandler } from './handler.ts';
import {
  DbFailure,
  fakeDeps,
  importFile,
  orderReceipt,
  OWNER,
  receipt,
  RUN_ID,
  TOKEN,
} from './testing.ts';

type Fake = ReturnType<typeof fakeDeps>;

function post(fake: Fake, body: unknown, token: string | null = TOKEN): Promise<Response> {
  return createHandler(fake.deps)(
    new Request('https://example.test/agent-api', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

async function call(fake: Fake, body: unknown, token: string | null = TOKEN) {
  const response = await post(fake, body, token);
  const answer = (await response.json()) as Record<string, unknown> & {
    error?: Record<string, unknown> & { code: string; message: string };
  };
  return { status: response.status, answer };
}

const NO_RUN = { id: '01TOKEN0000000000000000000', owner_email: OWNER, run_id: null };
const CARD_ID = '01CARD00000000000000000000';

const CARD = {
  name: 'Butterkeks 200 g',
  category: 'Солодке',
  barcode: '4006381333931',
  product_family_id: 'cookies',
  package_size: 200,
  package_unit: 'g',
  nutrition_basis: 'per_100_g',
  energy_kj: 1883,
  energy_kcal: 450,
  fat_g: 15,
  carbohydrate_g: 70,
  protein_g: 7,
  allergens: ['gluten'],
  ingredients_text: 'Weizenmehl, Zucker',
  product_url: 'https://www.shop.example.com/keks',
};
const SAVED = {
  card_id: CARD_ID,
  action: 'created',
  dry_run: false,
  filled: [],
  linked: ['p1'],
  already_linked: [],
  link_conflicts: [],
};
const cardRpcs = (overrides: Record<string, (args: Record<string, unknown>) => unknown> = {}) => ({
  match_agent_card: () => ({ card: null, possible: [] }),
  save_agent_card: () => SAVED,
  log_product_lookups: () => 1,
  ...overrides,
});

describe('access', () => {
  it('knows the token only by its hash', async () => {
    const fake = fakeDeps({ rpcs: { agent_work_summary: () => ({}) } });
    expect((await call(fake, { op: 'work' })).status).toBe(200);
    expect(fake.argsOf('authenticate_agent_token')).toEqual([
      { p_token_hash: await sha256Hex(TOKEN), p_heartbeat: true },
    ]);
    expect(JSON.stringify(fake.calls)).not.toContain(TOKEN);
  });

  it.each([
    ['no token', null, undefined],
    ['a token of another kind', 'fte_' + 'A'.repeat(43), undefined],
    ['a revoked token', TOKEN, null],
  ])('answers 401 to %s', async (_label, token, row) => {
    const fake = fakeDeps(row === null ? { token: null } : {});
    const { status, answer } = await call(fake, { op: 'work' }, token);
    expect(status).toBe(401);
    expect(answer.error).toMatchObject({ code: 'unauthorized', next: expect.any(String) });
  });

  it('rejects other methods, broken bodies and unknown ops', async () => {
    const fake = fakeDeps();
    const get = await createHandler(fake.deps)(new Request('https://example.test/agent-api'));
    expect(get.status).toBe(405);
    expect((await call(fake, 'not json')).status).toBe(400);
    expect((await call(fake, '[]')).status).toBe(400);
    const { status, answer } = await call(fake, { op: 'delete_receipt' });
    expect(status).toBe(400);
    expect(answer.error!.next).toContain('receipt_submit');
    // An inherited property is not an op either.
    expect((await call(fake, { op: 'constructor' })).answer.error!.code).toBe('unknown_op');
  });

  it('allows a large body only for a photo', async () => {
    const fake = fakeDeps();
    const filler = 'x'.repeat(1_500_000);
    expect((await call(fake, { op: 'notify', filler })).status).toBe(413);
    expect((await call(fake, { op: 'card_photo', filler })).status).toBe(400);
  });

  it('lets nothing be written without an open run', async () => {
    const fake = fakeDeps({ token: NO_RUN });
    for (const op of ['receipt_submit', 'card_save', 'card_photo', 'notify', 'save_advice']) {
      const { status, answer } = await call(fake, { op });
      expect([op, status, answer.error!.code]).toEqual([op, 409, 'no_run']);
    }
  });

  it('hides internal failures', async () => {
    const fake = fakeDeps({ rpcs: { agent_work_summary: () => new DbFailure('XX000', 'secret') } });
    const { status, answer } = await call(fake, { op: 'work' });
    expect(status).toBe(500);
    expect(JSON.stringify(answer)).not.toContain('secret');
    expect(fake.logs).toHaveLength(1);
  });
});

describe('runs', () => {
  it('starts a run and returns the work, without counting as a sign of life', async () => {
    const fake = fakeDeps({
      token: NO_RUN,
      rpcs: {
        start_agent_run: (args) => ({ busy: false, run_id: args.p_id }),
        agent_work_summary: () => ({ receipts_waiting: 2 }),
      },
    });
    const { answer } = await call(fake, { op: 'start_run', trigger: 'cron', run_id: RUN_ID });
    expect(answer).toEqual({
      ok: true,
      busy: false,
      run_id: RUN_ID,
      work: { receipts_waiting: 2 },
    });
    expect(fake.argsOf('authenticate_agent_token')[0]!.p_heartbeat).toBe(false);
  });

  it('tells the second run to stop', async () => {
    const fake = fakeDeps({
      token: NO_RUN,
      rpcs: { start_agent_run: () => ({ busy: true, run_id: RUN_ID }) },
    });
    const { status, answer } = await call(fake, { op: 'start_run' });
    expect(status).toBe(200);
    expect(answer).toMatchObject({ busy: true, next: expect.stringContaining('Stop') });
    expect(fake.argsOf('agent_work_summary')).toEqual([]);
  });

  it('finishes once', async () => {
    const fake = fakeDeps({ rpcs: { finish_agent_run: () => null } });
    expect((await call(fake, { op: 'finish_run', summary: 'Готово' })).answer.status).toBe(
      'finished',
    );
    const later = fakeDeps({ token: NO_RUN });
    expect((await call(later, { op: 'finish_run', summary: 'Готово' })).answer.status).toBe(
      'already_finished',
    );
    expect((await call(fake, { op: 'finish_run' })).status).toBe(400);
  });
});

describe('receipts', () => {
  const withFile = (file: Record<string, unknown>, rpcs = {}) =>
    fakeDeps({
      rpcs: { agent_import_files: () => [file], agent_submit_receipt: () => null, ...rpcs },
    });
  const submit = { op: 'receipt_submit', file_id: 'f1', receipt: receipt() };

  it('lists waiting files without their storage paths', async () => {
    const fake = fakeDeps({
      rpcs: {
        list_agent_receipt_files: () => [
          { file_id: 'f1', source_kind: 'drive', sender: null, storage_path: 'a@b/c.pdf' },
        ],
      },
    });
    const { answer } = await call(fake, { op: 'receipts' });
    expect(answer.files).toEqual([{ file_id: 'f1', source_kind: 'drive' }]);
  });

  it('hands out the bytes of a file, and only of files meant for the agent', async () => {
    const files = { 'receipts/someone/imports/f1.pdf': '%PDF-1.7' };
    const fake = fakeDeps({ files, rpcs: { agent_import_files: () => [importFile()] } });
    const response = await post(fake, { op: 'receipt_download', file_id: 'f1' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await response.text()).toBe('%PDF-1.7');

    const { answer } = await call(fake, { op: 'receipt_file', file_id: 'f1' });
    expect(answer).toMatchObject({ file_id: 'f1', mime_type: 'application/pdf' });
    expect(answer).not.toHaveProperty('storage_path');

    const saved = withFile(importFile({ status: 'saved' }));
    expect((await call(saved, { op: 'receipt_download', file_id: 'f1' })).status).toBe(409);
    const gone = withFile(importFile());
    expect((await call(gone, { op: 'receipt_download', file_id: 'f1' })).status).toBe(404);
    const none = fakeDeps({ rpcs: { agent_import_files: () => [] } });
    expect((await call(none, { op: 'receipt_download', file_id: 'f9' })).status).toBe(404);
  });

  it('takes an Amazon order without row evidence only when the stored mail proves it', async () => {
    const order = orderReceipt();
    const mail = importFile({ mime_type: 'text/plain', storage_path: 'm.txt' });
    const submitted = (file: object, text: string) => {
      const fake = fakeDeps({
        files: { 'receipts/m.txt': text },
        rpcs: { agent_import_files: () => [file], agent_submit_receipt: () => null },
      });
      return call(fake, { op: 'receipt_submit', file_id: 'f1', receipt: order });
    };
    const text = 'Bestellnummer 123-1234567-1234567\nGesamtsumme 1.234,56 EUR';
    expect((await submitted(mail, text)).answer).toMatchObject({ status: 'queued' });
    // The same JSON over a mail about another order, and over a scan.
    expect((await submitted(mail, 'Gesamtsumme 1.234,56 EUR')).status).toBe(422);
    expect((await submitted({ ...mail, mime_type: 'application/pdf' }, text)).status).toBe(422);
  });

  it('opens no document that is the owner’s to decide', async () => {
    const owner = importFile({ status: 'needs_review', exception_kind: 'possible_duplicate' });
    const fake = withFile({ ...owner, manual_json: receipt({ store: 'Shop B' }) });
    for (const body of [
      { op: 'receipt_download', file_id: 'f1' },
      { op: 'receipt_file', file_id: 'f1', with_json: true },
      submit,
    ]) {
      const { status, answer } = await call(fake, body);
      expect([status, answer.error!.message]).toEqual([
        409,
        'The file is not open to you (needs_review, possible_duplicate)',
      ]);
      expect(JSON.stringify(answer)).not.toContain('Shop B');
    }
    expect(fake.argsOf('agent_submit_receipt')).toEqual([]);

    const refused = importFile({
      status: 'needs_review',
      exception_kind: 'validation',
      open_to_agent: true,
    });
    expect((await call(withFile(refused), submit)).answer).toMatchObject({ status: 'queued' });
  });

  it('lists what it may correct, and only counts what waits for the owner', async () => {
    const fake = withFile(importFile({ status: 'needs_review', open_to_agent: true }), {
      agent_imports_for_owner: () => ({ possible_duplicate: 2 }),
    });
    const { answer } = await call(fake, { op: 'attention' });
    expect(answer).toMatchObject({
      files: [{ file_id: 'f1', status: 'needs_review' }],
      for_owner: { possible_duplicate: 2 },
    });
    expect(JSON.stringify(answer)).not.toContain('open_to_agent');
  });

  it('submits a receipt that adds up', async () => {
    const fake = withFile(importFile());
    const { status, answer } = await call(fake, submit);
    expect(status).toBe(200);
    expect(answer).toMatchObject({ status: 'queued' });
    expect(fake.argsOf('agent_submit_receipt')).toEqual([
      { p_file_id: 'f1', p_manual_json: receipt() },
    ]);
  });

  it('stops one that does not, unless it is sent for review', async () => {
    const wrong = receipt({ total_orig: 7.23, total_raw_text: 'SUMME 7,23' });
    const fake = withFile(importFile());
    const refused = await call(fake, { ...submit, receipt: wrong });
    expect(refused.status).toBe(422);
    expect(refused.answer.error!.problems).toEqual([
      expect.stringContaining('1.00 is missing'),
      expect.any(String),
    ]);
    expect(fake.argsOf('agent_submit_receipt')).toEqual([]);

    const sent = await call(fake, { ...submit, receipt: wrong, for_review: true });
    expect(sent.answer).toMatchObject({ status: 'queued', for_review: true });
    expect(fake.argsOf('agent_submit_receipt')).toHaveLength(1);
  });

  it('treats a repeated submission as done, whatever the key order', async () => {
    const stored = Object.fromEntries(Object.entries(receipt()).reverse());
    const fake = withFile(importFile({ status: 'processing', manual_json: stored }));
    expect((await call(fake, submit)).answer).toMatchObject({
      status: 'processing',
      already_submitted: true,
    });
    const other = await call(fake, { ...submit, receipt: receipt({ store: 'Shop B' }) });
    expect(other.status).toBe(409);
    expect(fake.argsOf('agent_submit_receipt')).toEqual([]);
  });

  it('does not send a refused JSON round in circles', async () => {
    const fake = withFile(
      importFile({
        status: 'needs_review',
        open_to_agent: true,
        manual_json: receipt(),
        error_message: 'Причина',
      }),
    );
    const { status, answer } = await call(fake, submit);
    expect(status).toBe(409);
    expect(answer.error).toMatchObject({
      code: 'already_refused',
      message: expect.stringContaining('Причина'),
    });
  });

  it('rejects a document once', async () => {
    const reject = {
      op: 'receipt_reject',
      file_id: 'f1',
      kind: 'not_receipt',
      message: 'Це реклама',
    };
    const fake = withFile(importFile(), { agent_reject_receipt: () => null });
    expect((await call(fake, reject)).answer.status).toBe('needs_review');
    const again = withFile(importFile({ status: 'needs_review', exception_kind: 'not_receipt' }));
    expect((await call(again, reject)).answer.already_rejected).toBe(true);
    expect((await call(fake, { ...reject, kind: 'spam' })).status).toBe(400);
    const queued = withFile(importFile({ status: 'queued' }));
    expect((await call(queued, reject)).status).toBe(409);
  });

  it('returns the vocabulary for recognition', async () => {
    const { answer } = await call(fakeDeps(), { op: 'reference' });
    expect(answer).toMatchObject({
      categories: ['Pfand', 'Молочка', 'Солодке'],
      stores: ['Shop A', 'Shop B'],
      families: { milk: 'Milch / Молоко' },
      variants_by_family: { milk: { whole_milk: 'Vollmilch / Незбиране' } },
    });
  });

  it('turns a daily cap into an instruction', async () => {
    const fake = withFile(importFile(), {
      agent_submit_receipt: () => new DbFailure('PT429', 'Daily limit reached'),
    });
    const { status, answer } = await call(fake, submit);
    expect(status).toBe(429);
    expect(answer.error).toMatchObject({ code: 'daily_limit', next: expect.any(String) });
  });
});

describe('cards', () => {
  const save = {
    op: 'card_save',
    source: 'web',
    batch: 'web-2026-12-29',
    card: CARD,
    link_product_ids: ['p1'],
  };

  it('saves a web card with its source and logs the lookup', async () => {
    const fake = fakeDeps({ rpcs: cardRpcs() });
    const { status, answer } = await call(fake, save);
    expect(answer).toMatchObject({ card_id: CARD_ID, action: 'created', name: CARD.name });
    expect(status).toBe(200);
    const args = fake.argsOf('save_agent_card')[0]!;
    expect(args).toMatchObject({
      p_card_id: null,
      p_source: 'web',
      p_batch: 'web-2026-12-29',
      p_run_id: RUN_ID,
      p_dry_run: false,
    });
    expect(args.p_card).toMatchObject({
      import_source: 'edge-function',
      raw_import_json: {
        product: CARD,
        source: { kind: 'web', url: CARD.product_url },
        batch: 'web-2026-12-29',
      },
    });
    expect(fake.argsOf('log_product_lookups')[0]!.p_entries).toEqual([
      {
        product_id: 'p1',
        source: 'shop.example.com',
        outcome: 'found',
        url: CARD.product_url,
        card_id: CARD_ID,
      },
    ]);
  });

  it('passes on only the keys a card has', async () => {
    const fake = fakeDeps({ rpcs: cardRpcs() });
    const padded = { ...CARD, page_html: '<html>'.repeat(50), brand: null };
    expect((await call(fake, { ...save, card: padded })).status).toBe(200);
    const { p_card: row } = fake.argsOf('save_agent_card')[0]! as {
      p_card: { raw_import_json: { product: object } };
    };
    expect(JSON.stringify(row)).not.toContain('page_html');
    expect(row.raw_import_json.product).toEqual(CARD);
  });

  it('asks for the products of one step', async () => {
    const fake = fakeDeps({ rpcs: { agent_products_without_card: () => [] } });
    await call(fake, { op: 'products', todo: 'photo' });
    expect(fake.argsOf('agent_products_without_card')[0]!.p_todo).toBe('photo');
    expect((await call(fake, { op: 'products', todo: 'all' })).status).toBe(400);
  });

  it('runs dry without a run and without logging', async () => {
    const fake = fakeDeps({
      token: NO_RUN,
      rpcs: cardRpcs({ save_agent_card: () => ({ ...SAVED, card_id: null, dry_run: true }) }),
    });
    const { answer } = await call(fake, { ...save, dry_run: true });
    expect(answer).toMatchObject({ dry_run: true, action: 'created' });
    expect(fake.argsOf('log_product_lookups')).toEqual([]);
  });

  it.each([
    [{ product_url: undefined }, 'product_url is required'],
    [{ product_url: 'http://shop.example.com/x' }, 'product_url'],
    [{ product_url: 'https://[' }, 'product_url'],
    [{ barcode: '2912345678902' }, 'ваговий код'],
    [{ barcode: '4006381333930' }, 'контрольна цифра'],
    [{ category: 'Sweets' }, 'Sweets'],
    [{ product_family_id: 'nope' }, 'nope'],
    [{ allergens: ['Weizen'] }, '"gluten"'],
    [{ package_unit: null }, 'разом'],
    [{ nutrition_basis: null }, 'колонки'],
    [{ saturated_fat_g: 40 }, 'saturated_fat_g'],
    [{ name: 'x'.repeat(301) }, 'name'],
    [{ ingredients_text: 'x'.repeat(10_001) }, 'ingredients_text'],
  ])('refuses %.80j', async (change, expected) => {
    const fake = fakeDeps({ rpcs: cardRpcs() });
    const { status, answer } = await call(fake, { ...save, card: { ...CARD, ...change } });
    expect(status).toBe(422);
    expect((answer.error!.problems as string[]).join('\n')).toContain(expected);
    expect(fake.argsOf('save_agent_card')).toEqual([]);
  });

  it('needs a batch tag and a known source', async () => {
    const fake = fakeDeps({ rpcs: cardRpcs() });
    expect((await call(fake, { ...save, batch: undefined })).status).toBe(400);
    expect((await call(fake, { ...save, batch: 'Bad Tag' })).status).toBe(400);
    expect((await call(fake, { ...save, source: 'memory' })).status).toBe(400);
  });

  it('passes on doubts about the numbers', async () => {
    const fake = fakeDeps({ rpcs: cardRpcs() });
    const { answer } = await call(fake, { ...save, card: { ...CARD, energy_kj: 450 } });
    expect(answer.warnings).toEqual([expect.stringContaining('енергія не сходиться')]);
  });

  it('completes an existing card and reports what it kept', async () => {
    const stored = {
      ...CARD,
      id: CARD_ID,
      name: 'Butterkeks',
      energy_kcal: 440,
      attributes: { Країна: 'DE' },
      review_notes: ['Стара примітка'],
    };
    const fake = fakeDeps({
      rpcs: cardRpcs({ match_agent_card: () => ({ card: stored, possible: [] }) }),
    });
    const { answer } = await call(fake, {
      ...save,
      card: { ...CARD, attributes: { країна: 'FR', Клас: 'I' }, review_notes: ['Нова'] },
    });
    expect(answer.kept).toEqual([
      { field: 'name', on_card: 'Butterkeks', offered: CARD.name },
      { field: 'energy_kcal', on_card: 440, offered: 450 },
    ]);
    expect(fake.argsOf('save_agent_card')[0]).toMatchObject({
      p_card_id: CARD_ID,
      p_card: {
        attributes: { Країна: 'DE', Клас: 'I' },
        review_notes: ['Стара примітка', 'Нова'],
      },
    });
  });

  it('asks before making a second card of the same name', async () => {
    const possible = [{ card_id: CARD_ID, name: CARD.name, barcode: null }];
    const fake = fakeDeps({
      rpcs: cardRpcs({ match_agent_card: () => ({ card: null, possible }) }),
    });
    const { status, answer } = await call(fake, save);
    expect(status).toBe(409);
    expect(answer.error).toMatchObject({ code: 'possible_duplicate', possible });
    expect((await call(fake, { ...save, new_card: true })).status).toBe(200);
  });

  const inboxDeps = (photos: Record<string, unknown>[] = []) =>
    fakeDeps({
      rpcs: {
        match_agent_card: () => ({ card: { id: CARD_ID }, possible: [] }),
        reserve_agent_photo_upload: () => null,
        attach_agent_card_photo: () => ({ photo_id: 'x', already: false }),
      },
      tables: {
        packaged_product_photos: photos,
        packaging_inbox_files: [
          {
            id: 'i1',
            original_filename: 'label.jpg',
            mime_type: 'image/jpeg',
            byte_size: 5,
            content_sha256: 'ab'.repeat(32),
            storage_bucket: 'packaging',
            storage_path: 'inbox/s/i1.jpg',
            status: 'new',
          },
        ],
      },
    });
  const photo = {
    op: 'card_photo',
    card_id: CARD_ID,
    kind: 'nutrition',
    batch: 'label-1',
    inbox_file_id: 'i1',
  };

  it('attaches an inbox file by reference', async () => {
    const fake = inboxDeps();
    expect((await call(fake, photo)).answer).toMatchObject({ already: false });
    expect([fake.uploads, fake.copies]).toEqual([[], []]);
    expect(fake.argsOf('reserve_agent_photo_upload')).toEqual([]);
    expect(fake.argsOf('attach_agent_card_photo')[0]).toMatchObject({
      p_inbox_file_id: 'i1',
      p_photo: { storage_path: 'inbox/s/i1.jpg', kind: 'nutrition', packaged_product_id: CARD_ID },
    });
    expect((await call(fake, { ...photo, inbox_file_id: 'i2' })).status).toBe(404);
  });

  it('lists the inbox in the order the photos were taken', async () => {
    const file = (id: string, name: string, taken: string | null) => ({
      id,
      original_filename: name,
      file_created_at: taken,
      created_at: '2026-12-29T10:00:00Z',
      status: 'new',
    });
    const fake = fakeDeps({
      tables: {
        packaging_inbox_files: [
          file('i5', 'a.jpg', null),
          file('i4', 'c.jpg', '2026-12-28T09:02:00Z'),
          file('i3', 'b.jpg', '2026-12-28T09:01:00Z'),
          file('i2', 'b.jpg', '2026-12-28T09:01:00Z'),
          file('i1', 'z.jpg', '2026-12-28T09:00:00Z'),
        ],
      },
    });
    const { answer } = await call(fake, { op: 'inbox' });
    const files = answer.files as { file_id?: string; id?: string }[];
    expect(files.map((entry) => entry.file_id ?? entry.id)).toEqual(['i1', 'i2', 'i3', 'i4', 'i5']);
  });

  it('gives a second card its own copy of an inbox file, and pays for it', async () => {
    const fake = inboxDeps([
      { id: 'ph', storage_path: 'inbox/s/i1.jpg', packaged_product_id: 'another card' },
    ]);
    const copy = `${OWNER}/${CARD_ID}/agent-${'ab'.repeat(20)}.jpg`;
    expect((await call(fake, photo)).answer).toMatchObject({ already: false });
    expect(fake.copies).toEqual([['inbox/s/i1.jpg', copy]]);
    expect(fake.argsOf('reserve_agent_photo_upload')).toEqual([
      { p_storage_path: copy, p_bytes: 5 },
    ]);
    expect(fake.argsOf('attach_agent_card_photo')[0]).toMatchObject({
      p_inbox_file_id: 'i1',
      p_photo: { storage_path: copy, packaged_product_id: CARD_ID, note: 'label.jpg' },
    });
    // The reply was lost before the row was written: the copy exists, which is fine.
    expect((await call(fake, photo)).status).toBe(200);
  });

  describe('uploads', () => {
    const upload = {
      op: 'card_photo',
      card_id: CARD_ID,
      kind: 'front',
      batch: 'label-1',
      data: btoa('\xFF\xD8\xFF\xE0 pretend jpeg'),
    };
    const deps = (attach: () => unknown) =>
      fakeDeps({
        rpcs: {
          match_agent_card: () => ({ card: { id: CARD_ID }, possible: [] }),
          reserve_agent_photo_upload: () => null,
          release_agent_photo_upload: () => null,
          attach_agent_card_photo: attach,
        },
      });

    it('names the object by its content and pays the quota first', async () => {
      const fake = deps(() => ({ photo_id: 'x', already: false }));
      expect((await call(fake, upload)).status).toBe(200);
      expect(fake.uploads).toEqual([
        {
          bucket: 'packaging',
          path: expect.stringMatching(
            new RegExp(`^${OWNER}/${CARD_ID}/agent-[0-9a-f]{40}\\.jpg$`),
          ) as string,
          type: 'image/jpeg',
        },
      ]);
      const names = fake.calls.map((entry) => entry.name);
      expect(names.indexOf('reserve_agent_photo_upload')).toBeLessThan(
        names.indexOf('attach_agent_card_photo'),
      );
    });

    it('removes the object only after a definite refusal', async () => {
      const refused = deps(() => new DbFailure('PT409', 'The card already has 20 photos'));
      expect((await call(refused, upload)).status).toBe(409);
      expect(refused.removed).toHaveLength(1);
      expect(refused.argsOf('release_agent_photo_upload')).toEqual([
        { p_storage_path: refused.removed[0] },
      ]);
      const unclear = deps(() => new DbFailure('08006', 'connection lost'));
      expect((await call(unclear, upload)).status).toBe(500);
      expect(unclear.removed).toEqual([]);
      expect(unclear.argsOf('release_agent_photo_upload')).toEqual([]);
    });

    it('stores nothing that is not a photo or a PDF', async () => {
      const fake = deps(() => null);
      const html = await call(fake, { ...upload, data: btoa('<html>') });
      expect(html.status).toBe(415);
      expect(fake.uploads).toEqual([]);
    });
  });

  it('previews an undo and removes uploaded photos only when confirmed', async () => {
    const result = {
      batch: 'web-1',
      dry_run: true,
      removed: [],
      kept: [],
      storage_paths: ['a/agent-1.jpg'],
    };
    const fake = fakeDeps({ rpcs: { undo_agent_card_batch: () => result } });
    const preview = await call(fake, { op: 'cards_undo', batch: 'web-1' });
    expect(preview.answer.next).toContain('confirm');
    expect(fake.removed).toEqual([]);
    await call(fake, { op: 'cards_undo', batch: 'web-1', confirm: true });
    expect(fake.removed).toEqual(['a/agent-1.jpg']);
    expect(fake.argsOf('undo_agent_card_batch').map((args) => args.p_dry_run)).toEqual([
      true,
      false,
    ]);
  });

  it('groups the cards one store product may stand for', async () => {
    const answer = { product_id: 'p1', added: ['c1', 'c2'], already: [], group_size: 2 };
    const fake = fakeDeps({ rpcs: { group_agent_cards: () => answer } });
    const request = {
      op: 'card_group',
      product_id: 'p1',
      card_ids: ['c1', 'c2', 'c1'],
      batch: 'web-1',
    };
    expect((await call(fake, request)).answer).toEqual({ ok: true, ...answer });
    expect(fake.argsOf('group_agent_cards')).toEqual([
      { p_product_id: 'p1', p_card_ids: ['c1', 'c2'], p_batch: 'web-1', p_dry_run: false },
    ]);
    expect((await call(fake, { ...request, card_ids: 'c1' })).status).toBe(400);
    expect((await call(fake, { ...request, batch: undefined })).status).toBe(400);

    const idle = fakeDeps({ rpcs: { group_agent_cards: () => answer }, token: NO_RUN });
    expect((await call(idle, request)).answer.error?.code).toBe('no_run');
    expect((await call(idle, { ...request, dry_run: true })).status).toBe(200);
  });

  it('keeps lookups to https addresses', async () => {
    const fake = fakeDeps({ rpcs: { log_product_lookups: () => 1 } });
    const entry = { product_id: 'p1', source: 'shop.example.com', outcome: 'blocked' };
    expect((await call(fake, { op: 'lookups', entries: [entry] })).answer).toMatchObject({
      logged: 1,
      repeated: 0,
    });
    const bad = await call(fake, {
      op: 'lookups',
      entries: [{ ...entry, url: 'javascript:alert(1)' }],
    });
    expect(bad.status).toBe(400);
  });
});

describe('household', () => {
  const notify = { op: 'notify', kind: 'info', title: 'Готово', body: 'Чеки занесено' };

  it('gives every message a key, so a repeat is not sent twice', async () => {
    let sent = 0;
    const fake = fakeDeps({
      rpcs: {
        consume_agent_quota: () => null,
        enqueue_notification: () => ((sent += 1) === 1 ? 'n1' : null),
      },
    });
    expect((await call(fake, notify)).answer).toMatchObject({ status: 'queued' });
    expect((await call(fake, notify)).answer).toMatchObject({ status: 'already_sent' });
    const keys = fake.argsOf('enqueue_notification').map((args) => args.p_dedupe_key);
    expect(keys[0]).toMatch(/^agent:info:[0-9a-f]{32}$/);
    expect(keys[1]).toBe(keys[0]);
    for (const url of ['//evil.example.com', '/\\evil.example.com', 'https://evil.example.com']) {
      expect((await call(fake, { ...notify, url })).status).toBe(400);
    }
    const link = { ...notify, body: 'Увійди: https://evil.example.com' };
    expect((await call(fake, link)).answer).toMatchObject({ error: { code: 'invalid' } });
  });

  it('says which part of the app is missing', async () => {
    const fake = fakeDeps({ rpcs: { consume_agent_quota: () => null } });
    for (const body of [notify, { op: 'shopping_list' }]) {
      const { status, answer } = await call(fake, body);
      expect(status).toBe(503);
      expect(answer.error).toMatchObject({ code: 'part_missing', next: expect.any(String) });
    }
  });

  it('saves the same advice under the same id', async () => {
    const fake = fakeDeps({
      rpcs: { consume_agent_quota: () => null, save_shopping_advice: () => null },
    });
    const advice = {
      op: 'save_advice',
      body: 'Молоко дешевше в іншому магазині',
      valid_until: new Date(Date.now() + 86_400_000).toISOString(),
    };
    const first = await call(fake, advice);
    const second = await call(fake, advice);
    expect(first.answer.advice_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(second.answer.advice_id).toBe(first.answer.advice_id);
    expect((await call(fake, { ...advice, valid_until: '2020-01-01' })).status).toBe(400);
  });

  it('keeps advice items to the shape the shopping page shows', async () => {
    const fake = fakeDeps({
      rpcs: { consume_agent_quota: () => null, save_shopping_advice: () => null },
    });
    const send = (items: unknown) =>
      call(fake, {
        op: 'save_advice',
        body: 'Порада',
        valid_until: new Date(Date.now() + 86_400_000).toISOString(),
        items,
      });
    const item = { text: 'Молоко', item_id: 'i1', store: 'Shop A' };
    expect((await send([{ ...item, price: 1 }, { text: 'Хліб' }])).status).toBe(200);
    expect(fake.argsOf('save_shopping_advice')[0]!.p_items).toEqual([item, { text: 'Хліб' }]);
    for (const wrong of [
      ['Молоко'],
      [{ name: 'Молоко' }],
      {},
      Array(41).fill({ text: 'x'.repeat(500) }),
    ]) {
      expect((await send(wrong)).status).toBe(400);
    }
  });

  it('passes photo requests on and returns the answer per product', async () => {
    const fake = fakeDeps({
      rpcs: { request_product_photos: () => [{ product_id: 'p1', status: 'requested' }] },
    });
    const { answer } = await call(fake, {
      op: 'photo_request',
      items: [{ product_id: 'p1', reason: 'Немає складу', shots: ['nutrition'] }],
    });
    expect(answer.results).toEqual([{ product_id: 'p1', status: 'requested' }]);
  });
});
