import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ULID, asUser, scalar } from './lib/pglite-app-schema.mjs';
import { applyMigration, createDatabaseBefore } from './lib/pglite-full-schema.mjs';

const OWNER = 'a@example.com';
const PARTNER = 'b@example.com';
const STRANGER = 'c@example.com';
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const pid = (n) => ULID(`P${n}`);
const rid = (n) => ULID(`R${n}`);

const MIGRATION = '20261229110000_agent_api.sql';
const db = await createDatabaseBefore(MIGRATION);

/** Every agent RPC is exercised as service_role: what the Edge Function has. */
async function agent(sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    // In a transaction that this call broke, the rollback resets the role.
    await db.exec('reset role').catch(() => {});
  }
}
const agentValue = async (sql, params = []) => Object.values((await agent(sql, params))[0])[0];
const one = (sql, params = []) => scalar(db, sql, params);

async function fails(promise, pattern, code) {
  await assert.rejects(promise, (error) => {
    assert.match(String(error.message), pattern);
    if (code) assert.equal(error.code, code);
    return true;
  });
}

let cardNumber = 0;
/** A complete packaged_products row, the way packages/domain builds it. */
function card(overrides = {}) {
  cardNumber += 1;
  return {
    id: ULID(`C${cardNumber}`),
    name: `Testkeks ${cardNumber} 200 g`,
    brand: null,
    barcode: null,
    category: 'Солодке',
    product_family_id: null,
    product_variant_id: null,
    is_organic: null,
    package_size: null,
    package_unit: null,
    package_count: null,
    serving_size: null,
    nutrition_basis: null,
    energy_kj: null,
    energy_kcal: null,
    fat_g: null,
    saturated_fat_g: null,
    carbohydrate_g: null,
    sugars_g: null,
    fibre_g: null,
    protein_g: null,
    salt_g: null,
    nutri_score: null,
    allergens: [],
    allergen_traces: [],
    ingredients_text: null,
    notes: null,
    product_url: 'https://shop.example.com/keks',
    review_notes: [],
    attributes: {},
    import_source: 'edge-function',
    raw_import_json: { batch: 'web-test-1' },
    created_at: '2026-12-29T10:00:00.000Z',
    updated_at: '2026-12-29T10:00:00.000Z',
    ...overrides,
  };
}
const RUN = ULID('RUN1');
const save = ({
  id = null,
  row,
  links = [],
  source = 'web',
  batch = 'web-test-1',
  dryRun = false,
}) =>
  agentValue(`select public.save_agent_card($1, $2::jsonb, $3, $4, $5, $6, $7)`, [
    id,
    JSON.stringify(row),
    links,
    source,
    batch,
    RUN,
    dryRun,
  ]);
const undo = (batch, dryRun) =>
  agentValue('select public.undo_agent_card_batch($1, $2)', [batch, dryRun]);

try {
  await db.exec(`insert into public.app_users (email) values ('${OWNER}'), ('${PARTNER}')`);
  await db.exec(`
    insert into public.categories (name, group_name) values
      ('Солодке', 'Продукти'), ('Молочка', 'Продукти'), ('Pfand', 'Інше')
    on conflict do nothing;
  `);

  // The service role bypasses RLS on Supabase.
  await db.exec(`
    grant usage on schema extensions to anon, authenticated, service_role;
    alter role service_role bypassrls;
  `);
  await applyMigration(db, MIGRATION);

  // ── Grants: nothing but the three owner RPCs is reachable from a browser ──
  const exposed = await db.query(`
    select p.proname, r.rolname
      from pg_proc p
      cross join (values ('anon'), ('authenticated')) as r(rolname)
     where p.pronamespace = 'public'::regnamespace
       and (p.proname ~ '(agent|photo_request|product_photos|packaging_inbox|product_lookups)')
       and p.proname not in ('submit_agent_receipt_json', 'reject_agent_receipt_file')
       and has_function_privilege(r.rolname, p.oid, 'execute')
     order by 1, 2`);
  assert.deepEqual(
    exposed.rows.map((row) => `${row.proname}:${row.rolname}`),
    [
      'create_agent_token:authenticated',
      'dismiss_photo_request:authenticated',
      'revoke_agent_token:authenticated',
    ],
  );
  const withoutRls = await db.query(`
    select relname from pg_class
     where relname in ('agent_access_tokens', 'agent_runs', 'product_lookup_log', 'photo_requests',
                       'agent_card_changes', 'agent_photo_uploads', 'agent_daily_usage')
       and not relrowsecurity`);
  assert.deepEqual(withoutRls.rows, []);
  for (const table of [
    'product_lookup_log',
    'agent_card_changes',
    'agent_photo_uploads',
    'agent_daily_usage',
  ]) {
    await fails(asUser(db, OWNER, `select * from public.${table}`), /permission denied/);
  }

  // ── Tokens: shown once, stored as a hash, private to their owner ──────────
  const token = (
    await asUser(db, OWNER, `select public.create_agent_token($1, ' Хмарний Claude ') as token`, [
      ULID('T1'),
    ])
  ).rows[0].token;
  assert.match(token, /^fta_[A-Za-z0-9_-]{43}$/);
  assert.equal(await one('select token_hash from public.agent_access_tokens'), sha256(token));
  await fails(asUser(db, OWNER, 'select token_hash from public.agent_access_tokens'), /denied/);
  const visibleTo = async (email) =>
    (await asUser(db, email, 'select id, label from public.agent_access_tokens')).rows;
  assert.deepEqual(await visibleTo(OWNER), [{ id: ULID('T1'), label: 'Хмарний Claude' }]);
  assert.deepEqual(await visibleTo(PARTNER), []);
  await fails(
    asUser(db, STRANGER, 'select public.create_agent_token($1, $2)', [ULID('TX'), 'x']),
    /Not authorized/,
  );
  await fails(
    asUser(db, PARTNER, 'select public.revoke_agent_token($1)', [ULID('T1')]),
    /not found/,
  );
  for (const id of ['T2', 'T3']) {
    await asUser(db, OWNER, 'select public.create_agent_token($1, $2)', [ULID(id), id]);
  }
  await fails(
    asUser(db, OWNER, 'select public.create_agent_token($1, $2)', [ULID('T4'), 'x']),
    /Too many active/,
  );
  await asUser(db, OWNER, 'select public.revoke_agent_token($1)', [ULID('T2')]);

  const auth = (value, heartbeat = true) =>
    agent('select * from public.authenticate_agent_token($1, $2)', [sha256(value), heartbeat]);
  assert.deepEqual(await auth('fta_wrong'), []);
  assert.deepEqual(await auth(token), [{ id: ULID('T1'), owner_email: OWNER, run_id: null }]);
  // Losing the allowlist entry closes the door even though the token row is intact.
  await db.exec('begin; set constraints all deferred;');
  await db.query(
    `alter table public.agent_access_tokens drop constraint agent_access_tokens_owner_email_fkey`,
  );
  await db.query('delete from public.app_users where email = $1', [OWNER]);
  assert.deepEqual(await auth(token), []);
  await db.exec('rollback');

  // ── Runs: one at a time, a silent one is replaced after 30 minutes ────────
  const start = (id) =>
    agentValue('select public.start_agent_run($1, $2, $3)', [ULID(id), ULID('T1'), 'receipts']);
  assert.equal(await agentValue('select public.agent_run_active()'), false);
  assert.deepEqual(await start('RUN1'), { busy: false, run_id: RUN });
  assert.equal(await agentValue('select public.agent_run_active()'), true);
  assert.deepEqual(await start('RUN1'), { busy: false, run_id: RUN }, 'a repeated start is safe');
  assert.equal((await start('RUN2')).busy, true);
  const age = (minutes) =>
    db.query(
      `update public.agent_runs set heartbeat_at = now() - make_interval(mins => $1) where finished_at is null`,
      [minutes],
    );
  await age(31);
  assert.equal(await agentValue('select public.agent_run_active()'), false);
  // Any call of the run revives it; `start` must not, or a dead run would block itself.
  await auth(token, false);
  assert.equal(await agentValue('select public.agent_run_active()'), false);
  assert.equal((await auth(token))[0].run_id, RUN);
  assert.equal(await agentValue('select public.agent_run_active()'), true);
  await age(31);
  assert.deepEqual(await start('RUN2'), { busy: false, run_id: ULID('RUN2') });
  assert.match(
    await one('select summary from public.agent_runs where id = $1', [RUN]),
    /обірвався/,
  );
  await agent('select public.finish_agent_run($1, $2)', [ULID('RUN2'), ' Готово ']);
  assert.equal(await agentValue('select public.agent_run_active()'), false);
  await fails(agent('select public.finish_agent_run($1, $2)', ['nope', 'x']), /not found/, 'PT404');
  assert.equal(
    (await asUser(db, PARTNER, 'select id from public.agent_runs')).rows.length,
    2,
    'the household sees the runs',
  );

  // ── Store products and purchases ──────────────────────────────────────────
  // [product, name, category, [[receipt, qty, total]...]]
  await db.query(
    `insert into public.receipts (id, date, store, currency, total_orig, fx_rate_eur, total_eur, paid_by, source)
     values ($1, current_date - 1, 'Shop A', 'EUR', 10, 1, 10, $4, 'photo'),
            ($2, current_date - 5, 'Shop A', 'EUR', 10, 1, 10, $4, 'photo'),
            ($3, current_date - 90, 'Shop B', 'EUR', 10, 1, 10, $4, 'photo')`,
    [rid(1), rid(2), rid(3), OWNER],
  );
  const products = [
    [1, 'Shop A', 'Keks', 'Солодке', [1]],
    [2, 'Shop A', 'Milch', 'Молочка', [1, 2]],
    [3, 'Shop A', 'Quark', 'Молочка', [2]],
    [4, 'Shop B', 'Alter Kaese', 'Молочка', [3]],
    [5, 'Shop A', 'Pfand', 'Pfand', [1]],
    ...[6, 7, 8, 9, 10].map((n) => [n, 'Shop A', `Riegel ${n}`, 'Солодке', [2]]),
  ];
  for (const [n, store, name, category, receipts] of products) {
    await db.query(
      'insert into public.products (id, name, store, category) values ($1, $2, $3, $4)',
      [pid(n), name, store, category],
    );
    for (const receipt of receipts) {
      await db.query(
        `insert into public.items (id, receipt_id, product_id, product_name, raw_product_name, category,
                                   qty, unit_price_orig, total_orig, total_eur, consumed_by)
         values ($1, $2, $3, $4, $4, $5, 1, 2, 2, 2, 'shared')`,
        [ULID(`I${n}X${receipt}`), rid(receipt), pid(n), name.toUpperCase(), category],
      );
    }
  }
  const queue = (args = {}) =>
    agent(
      `select * from public.agent_products_without_card($1, $2, $3, $4, $5, $6)`,
      [args.query, args.store, args.receipt, args.since, args.todo, args.limit].map(
        (value) => value ?? null,
      ),
    );
  const all = await queue();
  assert.deepEqual(
    all.slice(0, 3).map((row) => row.product_name),
    ['Milch', 'Keks', 'Quark'],
    'newest purchase first, then the one bought more often',
  );
  assert.equal(all.length, 9, 'the deposit row is not a product to describe');
  assert.equal(Number(all[0].total_count), 9);
  assert.deepEqual(all[0].receipt_labels, ['MILCH']);
  assert.deepEqual(
    (await queue({ receipt: rid(1) })).map((row) => row.product_name),
    ['Milch', 'Keks'],
  );
  assert.deepEqual(
    (await queue({ store: 'Shop B' })).map((row) => row.product_name),
    ['Alter Kaese'],
  );

  // ── Lookups: remembered, retry-safe, visible in the queue ─────────────────
  const log = (entries) =>
    agentValue('select public.log_product_lookups($1, $2::jsonb)', [RUN, JSON.stringify(entries)]);
  const lookup = {
    product_id: pid(1),
    source: 'shop.example.com',
    query: 'Keks',
    outcome: 'not_found',
  };
  assert.equal(await log([lookup, { ...lookup, product_id: pid(2), outcome: 'blocked' }]), 2);
  assert.equal(await log([lookup]), 0, 'a repeated answer is not logged twice');
  assert.equal((await queue({ todo: 'lookup' })).length, 7);
  const names = async (args) => (await queue(args)).map((row) => row.product_name);
  assert.deepEqual(await names({ todo: 'photo' }), ['Milch', 'Keks'], 'nobody asked for these yet');
  assert.deepEqual(
    (await agentValue('select public.agent_work_summary()')).recent_receipts,
    [
      { receipt_id: rid(1), store: 'Shop A', to_look_up: 0, to_photograph: 2 },
      { receipt_id: rid(2), store: 'Shop A', to_look_up: 6, to_photograph: 1 },
    ].map((row, index) => ({
      ...row,
      date: new Date(Date.now() - [1, 5][index] * 86_400_000).toISOString().slice(0, 10),
    })),
    'every receipt of the last week, no matter who saved it',
  );
  await db.exec('begin');
  assert.equal(await log([{ ...lookup, source: 'none', outcome: 'not_needed' }]), 1);
  assert.deepEqual(await names({ todo: 'photo' }), ['Milch'], 'not_needed settles a product');
  await db.exec('rollback');
  assert.equal((await queue({ query: 'keks' }))[0].lookups[0].outcome, 'not_found');
  await fails(log([{ ...lookup, product_id: 'nope' }]), /Unknown product_id/, 'PT404');
  await fails(log([{ ...lookup, outcome: 'found', url: 'http://plain.example.com' }]), /url/);
  await fails(log([]), /Between 1 and 100/, 'PT400');

  // ── Cards: create, link, retry ────────────────────────────────────────────
  const first = card({
    name: 'Butterkeks 200 g',
    barcode: '4006381333931',
    nutrition_basis: 'per_100_g',
    energy_kcal: 450,
    review_notes: ['Перевір вагу'],
    attributes: { Країна: 'DE' },
  });
  const preview = await save({ row: first, links: [pid(1)], dryRun: true });
  assert.deepEqual(
    [preview.action, preview.card_id, preview.linked, preview.dry_run],
    ['created', null, [pid(1)], true],
  );
  assert.equal(await one('select count(*)::int from public.packaged_products'), 0);
  assert.equal(await one('select count(*)::int from public.agent_card_changes'), 0);
  assert.equal(
    await one(
      `select count(*)::int from public.agent_daily_usage where kind = 'cards' and used > 0`,
    ),
    0,
    'a dry run costs nothing',
  );

  const created = await save({ row: first, links: [pid(1)] });
  assert.equal(created.action, 'created');
  const cardId = created.card_id;
  const stored = async (id = cardId) =>
    (await db.query('select * from public.packaged_products where id = $1', [id])).rows[0];
  assert.equal((await stored()).import_source, 'edge-function');
  const match = await agentValue('select public.match_agent_card(null, $1, $2)', [
    '4006381333931',
    'anything',
  ]);
  assert.equal(match.card.id, cardId);
  const again = await save({ id: cardId, row: first, links: [pid(1)] });
  assert.deepEqual([again.action, again.already_linked], ['unchanged', [pid(1)]]);
  assert.equal(await one(`select used::int from public.agent_daily_usage where kind = 'cards'`), 1);

  // ── Links are paid one by one, and sizes are capped ───────────────────────
  const used = (kind) =>
    one('select coalesce(max(used), 0)::int from public.agent_daily_usage where kind = $1', [kind]);
  await db.exec('begin');
  await save({ id: cardId, row: first, links: [pid(2), pid(3)] });
  assert.deepEqual([await used('cards'), await used('links')], [1, 3], 'one card, three links');
  await db.query(`update public.agent_daily_usage set used = 199 where kind = 'links'`);
  await fails(
    save({ id: cardId, row: first, links: [pid(4), pid(6)] }),
    /limit reached: links/,
    'PT429',
  );
  await db.exec('rollback');
  await fails(save({ row: card({ notes: 'ї'.repeat(17_000) }) }), /larger than 32 KB/, 'PT400');
  await db.exec('begin');
  await db.query(`update public.agent_daily_usage set used = 1048000 where kind = 'card_bytes'`);
  await fails(save({ row: card() }), /limit reached: card_bytes/, 'PT429');
  await db.exec('rollback');

  // A name match only counts when neither side has a barcode.
  const possible = await agentValue('select public.match_agent_card(null, null, $1)', [
    ' butterkeks 200 g ',
  ]);
  assert.equal(possible.card, null);
  assert.equal(possible.possible[0].card_id, cardId);

  // ── Only empty fields are filled ──────────────────────────────────────────
  const completed = await save({
    id: cardId,
    batch: 'label-test-1',
    source: 'label',
    row: card({
      name: 'Other name',
      category: 'Молочка',
      brand: 'Marke',
      barcode: '4006381333931',
      nutrition_basis: 'per_100_g',
      energy_kcal: 999,
      fat_g: 12.5,
      product_url: 'https://elsewhere.example.com/x',
      review_notes: ['Перевір вагу', 'Нова примітка'],
      attributes: { Країна: 'FR', Клас: 'I' },
    }),
  });
  assert.deepEqual(completed.filled, ['attributes', 'brand', 'fat_g', 'review_notes']);
  const after = await stored();
  assert.equal(after.name, 'Butterkeks 200 g');
  assert.equal(after.category, 'Солодке');
  assert.equal(Number(after.energy_kcal), 450);
  assert.equal(Number(after.fat_g), 12.5);
  assert.equal(after.product_url, 'https://shop.example.com/keks');
  assert.deepEqual(after.attributes, { Країна: 'DE', Клас: 'I' });
  assert.deepEqual(after.review_notes, ['Перевір вагу', 'Нова примітка']);

  // Another printed column is not comparable, so its numbers are left out.
  const otherBasis = await save({
    id: cardId,
    row: card({ nutrition_basis: 'per_100_ml', salt_g: 1 }),
  });
  assert.equal(otherBasis.action, 'unchanged');
  await fails(
    save({ id: cardId, row: card({ barcode: '4000417025005' }) }),
    /another product/,
    'PT409',
  );

  // ── Refusals ──────────────────────────────────────────────────────────────
  await fails(save({ row: card({ product_url: null }) }), /product_url/, 'PT400');
  await fails(save({ row: card(), batch: 'Bad Batch' }), /batch must/, 'PT400');
  await fails(save({ row: card(), source: 'memory' }), /source must/, 'PT400');
  await fails(save({ row: card({ product_url: 'http://x.example.com' }) }), /product_url_https/);
  await fails(save({ row: card(), links: [pid(5)] }), /deposit/, 'PT409');
  await fails(save({ row: card(), links: ['nope'] }), /not found/, 'PT404');
  assert.equal(
    await one('select count(*)::int from public.packaged_products'),
    1,
    'a refused save leaves nothing behind',
  );
  const conflict = await save({ row: card({ name: 'Zweitkeks' }), links: [pid(1)] });
  assert.deepEqual(conflict.link_conflicts, [{ product_id: pid(1), card_id: cardId }]);
  assert.equal(
    await one('select packaged_product_id from public.products where id = $1', [pid(1)]),
    cardId,
    'a link made earlier stays',
  );

  // ── Photos: from the inbox by reference, uploads under a cap ──────────────
  await db.query(
    `insert into public.packaging_inbox_files
       (id, provider_file_id, original_filename, mime_type, byte_size, content_sha256, storage_path)
     values ($1, 'drive1', 'label.jpg', 'image/jpeg', 100, $2, 'inbox/s/1.jpg'),
            ($3, 'drive2', 'cat.jpg', 'image/jpeg', 100, $2, 'inbox/s/2.jpg')`,
    [ULID('F1'), sha256('x'), ULID('F2')],
  );
  const photo = (id, storagePath, target = cardId) => ({
    id: ULID(id),
    packaged_product_id: target,
    storage_path: storagePath,
    kind: 'nutrition',
    content_type: 'image/jpeg',
    byte_size: 100,
    sort_order: 0,
    note: null,
    created_at: '2026-12-29T10:00:00.000Z',
    updated_at: '2026-12-29T10:00:00.000Z',
  });
  const attach = (row, inbox = null, batch = 'label-test-1') =>
    agentValue('select public.attach_agent_card_photo($1::jsonb, $2, $3, $4)', [
      JSON.stringify(row),
      batch,
      RUN,
      inbox,
    ]);
  assert.equal((await attach(photo('PH1', 'inbox/s/1.jpg'), ULID('F1'))).already, false);
  assert.equal((await attach(photo('PH2', 'inbox/s/1.jpg'), ULID('F1'))).already, true);
  await fails(attach(photo('PH3', 'inbox/s/1.jpg', conflict.card_id)), /already attached/, 'PT409');
  // The door copies the file for a second card; the inbox keeps pointing at the first.
  await db.exec('begin');
  assert.equal(
    (await attach(photo('PH3', 'a/c/agent-copy.jpg', conflict.card_id), ULID('F1'))).already,
    false,
  );
  assert.equal(
    await one('select packaged_product_id from public.packaging_inbox_files where id = $1', [
      ULID('F1'),
    ]),
    cardId,
  );
  await db.exec('rollback');
  assert.equal(
    await one('select packaged_product_id from public.packaging_inbox_files where id = $1', [
      ULID('F1'),
    ]),
    cardId,
  );
  const MB = 1024 * 1024;
  const reserve = (name, bytes) =>
    agent('select public.reserve_agent_photo_upload($1, $2)', [`a/c/agent-${name}.jpg`, bytes]);
  await reserve('1', 40 * MB);
  await reserve('1', 40 * MB);
  await fails(reserve('2', 20 * MB), /Daily limit reached: photo_bytes/, 'PT429');
  await fails(
    agent(`select public.reserve_agent_photo_upload('inbox/x.jpg', 1)`),
    /own path/,
    'PT400',
  );
  // The total counts what is reserved, also before a photo row exists.
  await db.query(`insert into public.agent_photo_uploads values ('a/c/agent-old.jpg', $1)`, [
    255 * MB,
  ]);
  await fails(reserve('3', 6 * MB), /already take 300 MB/, 'PT429');
  await agent(`select public.release_agent_photo_upload('a/c/agent-1.jpg')`);
  await reserve('3', 6 * MB);
  // A deleted photo, here by its owner in the browser, gives its space back.
  await attach(photo('PH4', 'a/c/agent-3.jpg'));
  await agent(`select public.release_agent_photo_upload('a/c/agent-3.jpg')`);
  assert.equal(
    await one('select count(*)::int from public.agent_photo_uploads'),
    2,
    'still in use',
  );
  await asUser(
    db,
    OWNER,
    `delete from public.packaged_product_photos where storage_path = 'a/c/agent-3.jpg'`,
  );
  assert.equal(await one('select sum(byte_size)::int from public.agent_photo_uploads'), 255 * MB);

  const inbox = (id, status) =>
    agentValue('select public.resolve_packaging_inbox_file($1, $2, $3)', [
      ULID(id),
      status,
      'нотатка',
    ]);
  // The columns and the order that the "inbox" operation asks for.
  await agent(
    `select id, original_filename, mime_type, byte_size, file_created_at, created_at
       from public.packaging_inbox_files where status = 'new'
      order by file_created_at nulls last, original_filename, id`,
  );
  assert.equal(await inbox('F1', 'processed'), 'processed');
  assert.equal(await inbox('F1', 'processed'), 'already');
  assert.equal(await inbox('F2', 'ignored'), 'ignored');
  await fails(inbox('F9', 'processed'), /not found/, 'PT404');

  // ── Photo requests ────────────────────────────────────────────────────────
  const request = (...numbers) =>
    agentValue('select public.request_product_photos($1::jsonb)', [
      JSON.stringify(
        numbers.map((n) => ({
          id: ULID(`Q${n}X${Math.floor(performance.now() * 1000)}`),
          product_id: pid(n),
          reason: 'Немає складу',
          shots: ['nutrition', 'barcode'],
        })),
      ),
    ]);
  const statuses = async (...numbers) => (await request(...numbers)).map((row) => row.status);
  assert.deepEqual(await statuses(2, 1, 5, 99), [
    'requested',
    'not_needed',
    'not_needed',
    'unknown_product',
  ]);
  assert.deepEqual(await statuses(2), ['already_open']);
  assert.deepEqual(await statuses(3, 6, 7, 8, 9), [
    ...Array(4).fill('requested'),
    'store_limit_reached',
  ]);
  assert.deepEqual(await statuses(4), ['requested'], 'the limit is per store');
  await log([{ ...lookup, product_id: pid(9) }]);
  assert.equal((await queue({ query: 'riegel 9' }))[0].todo, 'photo_later');
  assert.deepEqual(
    await names({ todo: 'photo' }),
    [],
    'nothing can be asked while the store is full',
  );

  const open = (await asUser(db, PARTNER, `select id, product_id from public.photo_requests`)).rows;
  assert.equal(open.length, 6);
  const requestOf = (n) => open.find((row) => row.product_id === pid(n)).id;
  await fails(
    asUser(db, STRANGER, 'select public.dismiss_photo_request($1)', [requestOf(3)]),
    /Not authorized/,
  );
  await fails(
    asUser(db, PARTNER, `update public.photo_requests set status = 'done'`),
    /permission denied/,
  );
  await asUser(db, PARTNER, 'select public.dismiss_photo_request($1)', [requestOf(3)]);
  assert.deepEqual(await statuses(3), ['dismissed_before'], 'a dismissed request never comes back');
  assert.equal((await queue({ query: 'quark' }))[0].photo_request.status, 'dismissed');

  const statusOf = (n) =>
    one('select status from public.photo_requests where id = $1', [requestOf(n)]);
  await save({ row: card({ name: 'Milch 1 l' }), links: [pid(2)] });
  assert.equal(await statusOf(2), 'done', 'a card closes the request');
  await db.query('update public.products set packaging_not_applicable = true where id = $1', [
    pid(6),
  ]);
  assert.equal(await statusOf(6), 'dismissed', '«Без упаковки» closes the request');
  assert.deepEqual(await names({ todo: 'photo' }), ['Riegel 9'], 'a free place brings it back');
  assert.equal(
    await agentValue(`select public.resolve_photo_request($1, 'done')`, [requestOf(7)]),
    'done',
  );
  assert.equal(
    await agentValue(`select public.resolve_photo_request($1, 'dismissed')`, [requestOf(7)]),
    'done',
    'a resolved request keeps its first answer',
  );
  await log([{ ...lookup, product_id: pid(7) }]);
  assert.equal(
    (await queue({ query: 'riegel 7' }))[0].todo,
    'photo',
    'photographed, but still without a card: it may be asked for again',
  );
  // The trigger must never break the write that fires it.
  await db.exec('begin');
  await db.exec(
    'alter table public.photo_requests rename column resolved_at to resolved_at_renamed',
  );
  await db.query('update public.products set packaging_not_applicable = true where id = $1', [
    pid(8),
  ]);
  assert.equal(
    await one('select packaging_not_applicable from public.products where id = $1', [pid(8)]),
    true,
  );
  await db.exec('rollback');

  // ── Undo: only cards that are exactly as the agent left them ──────────────
  // Links go back too, with the «Без упаковки» mark that linking had cleared.
  const flag = (n) =>
    db.query(
      `update public.products set packaging_not_applicable = true,
              packaging_not_applicable_reason = 'non_food' where id = $1`,
      [pid(n)],
    );
  const product = async (n) =>
    (
      await db.query(
        `select packaged_product_id as card, packaging_not_applicable as flag,
                packaging_not_applicable_reason as reason from public.products where id = $1`,
        [pid(n)],
      )
    ).rows[0];
  const flagged = { card: null, flag: true, reason: 'non_food' };
  const batch = 'web-undo-1';
  await flag(8);
  await flag(10);
  await save({ id: cardId, row: card({ name: 'x' }), batch, links: [pid(8), pid(3)] });
  assert.deepEqual(await product(8), { card: cardId, flag: false, reason: null });
  const make = async (name, link) =>
    (
      await save({
        row: card({ name, product_url: 'https://www.shop.example.com/p' }),
        batch,
        links: link ? [pid(link)] : [],
      })
    ).card_id;
  const clean = await make('Clean', 10);
  const edited = await make('Edited', 7);
  const relinked = await make('Relinked');
  const photographed = await make('Photographed');
  const extended = await make('Extended');
  const improved = await make('Improved');
  await save({ id: improved, row: card({ brand: 'Marke' }), batch });
  await db.query(`update public.packaged_products set notes = 'my note' where id = $1`, [edited]);
  // Completing a card a person has changed must not make it look untouched again.
  await save({ id: edited, row: card({ brand: 'Marke' }), batch });
  await db.query('update public.products set packaged_product_id = $1 where id = $2', [
    relinked,
    pid(9),
  ]);
  await db.query(
    `insert into public.packaged_product_photos (id, packaged_product_id, storage_path) values ($1, $2, 'mine.jpg')`,
    [ULID('PHM'), photographed],
  );
  await save({
    id: extended,
    row: card({ brand: 'Marke' }),
    batch: 'label-test-1',
    source: 'label',
  });
  await attach(photo('PHA', `a@example.com/${clean}/agent-1.jpg`, clean), null, batch);

  const plan = await undo(batch, true);
  assert.deepEqual(plan.removed.map((row) => row.name).sort(), ['Clean', 'Improved']);
  assert.deepEqual(Object.fromEntries(plan.kept.map((row) => [row.name, row.reason])), {
    Edited: 'edited_since',
    Extended: 'changed_by_another_batch',
    Photographed: 'photo_added_by_hand',
    Relinked: 'linked_by_hand',
  });
  assert.ok(await stored(clean), 'the default is a preview');
  assert.deepEqual(
    plan.unlinked.map((row) => [row.product_id, row.card_id]),
    [
      [pid(3), cardId],
      [pid(8), cardId],
    ],
  );
  assert.equal((await product(8)).card, cardId);
  const receiptsBefore = await one('select count(*)::int from public.receipts');
  const productsBefore = await one('select count(*)::int from public.products');
  const undone = await undo(batch, false);
  assert.deepEqual(undone.storage_paths, [`a@example.com/${clean}/agent-1.jpg`]);
  assert.equal(await stored(clean), undefined);
  assert.ok(await stored(edited));
  assert.deepEqual(await product(8), flagged);
  assert.deepEqual(await product(3), { card: null, flag: false, reason: null });
  assert.deepEqual(await product(10), flagged, 'a removed card gives the mark back as well');
  assert.equal((await product(7)).card, edited, 'a card the owner worked on keeps its product');
  assert.equal((await product(1)).card, cardId, 'a link of another batch stays');
  assert.equal(await one('select count(*)::int from public.receipts'), receiptsBefore);
  assert.equal(await one('select count(*)::int from public.products'), productsBefore);
  const [returned] = await queue({ query: 'quark' });
  assert.deepEqual(
    [returned.lookups[0].outcome, returned.lookups[0].source],
    ['undone', 'shop.example.com'],
    'the product is back in the queue and remembers which source was wrong',
  );
  // The owner links it again: a repeated undo must not take that away.
  await db.query('update public.products set packaged_product_id = $1 where id = $2', [
    cardId,
    pid(3),
  ]);
  const repeated = await undo(batch, false);
  assert.deepEqual([repeated.removed, repeated.unlinked], [[], []]);
  assert.equal((await product(3)).card, cardId);
  await db.query('update public.products set packaged_product_id = null where id = $1', [pid(3)]);

  // ── Card search ───────────────────────────────────────────────────────────
  const found = await agent(`select * from public.search_agent_cards('keks butter')`);
  assert.deepEqual(
    found.map((row) => [row.card_id, row.products[0].name, row.batches, Number(row.photos_count)]),
    [[cardId, 'Keks', ['label-test-1', 'web-test-1', 'web-undo-1'], 1]],
  );
  assert.equal(
    (await agent(`select * from public.search_agent_cards('', '4006381333931')`)).length,
    1,
  );

  // ── Receipts go through part A's RPCs and count against the day ───────────
  await db.query(
    `insert into public.receipt_import_batches (id, uploaded_by, paid_by) values ('b', $1, $1)`,
    [OWNER],
  );
  const addFile = async (id, status) => {
    await db.query(`insert into storage.objects (bucket_id, name) values ('receipts', $1)`, [
      `imports/${id}.pdf`,
    ]);
    await db.query(
      `insert into public.receipt_import_files
         (id, batch_id, status, original_filename, mime_type, original_size_bytes, content_sha256,
          storage_path)
       values ($1, 'b', $2, 'scan.pdf', 'application/pdf', 10, $3, $4)`,
      [id, status, sha256(id), `imports/${id}.pdf`],
    );
  };
  for (const [index, status] of ['awaiting_agent', 'awaiting_agent', 'saved'].entries()) {
    await addFile(`f${index + 1}`, status);
  }
  const work = await agentValue('select public.agent_work_summary()');
  assert.equal(work.receipts_waiting, 2);
  assert.equal(work.inbox_new, 0);
  assert.equal(work.left_today.receipt_submissions, 100);
  assert.equal(work.products_without_card_30_days, 1, 'only Quark');
  await agent(`select public.agent_submit_receipt('f1', '{"items": [1]}')`);
  await agent(`select public.agent_reject_receipt('f2', 'uncertain', 'Не видно суми')`);
  await fails(agent(`select public.agent_submit_receipt('f3', '{"items": [1]}')`), /cannot accept/);
  assert.equal(
    await one(
      `select used::int from public.agent_daily_usage where kind = 'receipt_submissions' and day = (now() at time zone 'utc')::date`,
    ),
    1,
    'a refused submission is not counted',
  );
  const attention = await agent('select * from public.agent_import_files()');
  assert.deepEqual(attention, [], 'the document it rejected is the owner’s now');
  assert.deepEqual(await agentValue('select public.agent_imports_for_owner()'), { uncertain: 1 });
  const byId = await agent('select * from public.agent_import_files($1)', [['f1', 'f3']]);
  assert.deepEqual(
    byId.map((row) => [row.file_id, row.status, row.manual_json, row.reference, row.open_to_agent]),
    [['f1', 'queued', { items: [1] }, null, false]],
    'a browser upload is unknown here',
  );

  // The door and submit_agent_receipt_json must open exactly the same files.
  await db.query(
    `insert into public.email_import_sources
       (id, owner_email, paid_by, import_after, allowed_sender_domains, token_hash, token_hint)
     values ($1, $2, $2, current_date, '{shop.example.com}', $3, 'abcd')`,
    [ULID('SRC'), OWNER, sha256('source')],
  );
  await db.query(
    `insert into public.email_import_messages
       (id, source_id, provider_message_id, status, received_at)
     values ($1, $2, 'm1', 'imported', now())`,
    [ULID('MSG'), ULID('SRC')],
  );
  await addFile('m', 'needs_review');
  const kinds = [
    'validation',
    'save_failed',
    'parse_failed',
    'possible_duplicate',
    'not_receipt',
    'uncertain',
    null,
  ];
  const openFiles = [];
  for (const status of [
    'awaiting_agent',
    'needs_review',
    'duplicate',
    'saved',
    'queued',
    'discarded',
  ]) {
    for (const kind of kinds) {
      for (const origin of ['mail', 'agent', 'browser']) {
        await db.exec('begin');
        await db.query(
          `update public.receipt_import_files
              set status = $1, exception_kind = $2, email_message_id = $3, agent_submitted_at = $4
            where id = 'm'`,
          [
            status,
            kind,
            origin === 'mail' ? ULID('MSG') : null,
            origin === 'agent' ? new Date() : null,
          ],
        );
        const rule = await one(
          `select public.agent_import_file_open(f) from public.receipt_import_files f where f.id = 'm'`,
        );
        const accepted = await agent(
          `select public.submit_agent_receipt_json('m', '{"items": [1]}')`,
        ).then(
          () => true,
          (error) => {
            assert.match(error.message, /cannot (accept|submit)/);
            return false;
          },
        );
        await db.exec('rollback');
        const label = [status, kind, origin].join(' ');
        assert.equal(rule, accepted, `${label}: the door says ${rule}, the import ${accepted}`);
        if (rule && status !== 'awaiting_agent') openFiles.push(label);
      }
    }
  }
  assert.deepEqual(
    openFiles,
    ['validation', 'save_failed', 'parse_failed'].flatMap((kind) =>
      ['mail', 'agent'].map((origin) => `needs_review ${kind} ${origin}`),
    ),
  );

  // ── Daily caps ────────────────────────────────────────────────────────────
  await db.query(`update public.agent_daily_usage set used = 150 where kind = 'cards'`);
  await fails(save({ row: card() }), /Daily limit reached: cards/, 'PT429');
  await db.query(`update public.agent_daily_usage set used = 20 where kind = 'notifications'`);
  await agent(`select public.consume_agent_quota('notifications', 20)`);
  await fails(agent(`select public.consume_agent_quota('notifications')`), /Daily limit/, 'PT429');
  await fails(agent(`select public.consume_agent_quota('anything')`), /Unknown quota/, 'PT400');

  console.log('agent API SQL checks passed');
} finally {
  await db.close();
}
