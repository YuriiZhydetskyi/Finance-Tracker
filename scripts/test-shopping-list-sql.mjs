// The shopping list migration on the real schema: constraints, RLS, the crossing
// off of items through the real save paths, undo, prices and the overview shape.

import assert from 'node:assert/strict';
import {
  ULID,
  applyCanonicalStoresMigrations,
  asUser,
  createPreDeployDatabase,
  migrationText,
  scalar,
} from './lib/pglite-app-schema.mjs';

const ANNA = 'anna@example.com';
const BORYS = 'borys@example.com';
const OUTSIDER = 'outsider@example.com';

const database = await createPreDeployDatabase();
const { db } = database;
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = (sql, params = []) => scalar(db, sql, params);
const as = async (email, sql, params = []) => (await asUser(db, email, sql, params)).rows;

async function expectFailure(promise, { code, message }, why) {
  const check = (error) => {
    if (code) assert.equal(error.code, code, `${error.code}: ${error.message}`);
    if (message) assert.match(String(error.message), message);
    return true;
  };
  await assert.rejects(promise, check, why);
}

async function asServiceRole(sql, params = []) {
  await db.exec('set role service_role');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}

// ── Schema and data ─────────────────────────────────────────────────────────
// The bootstrap mirrors the taxonomy tables without their names; the list needs them.
await db.exec(`
  alter role service_role bypassrls;
  grant usage on schema auth, extensions to authenticated, service_role;
  alter table public.product_families
    add column name_uk text, add column name_en text, add column name_de text,
    add column aliases text[] not null default '{}';
  alter table public.product_variants
    add column name_uk text, add column name_en text, add column name_de text,
    add column aliases text[] not null default '{}';
`);
await applyCanonicalStoresMigrations(database);
await db.exec(
  (await migrationText('20261025200000_items_three_decimal_unit_prices.sql')).replace(
    'drop view public',
    'drop view if exists public',
  ),
);
for (const file of [
  '20261026190000_packaged_product_review_notes.sql',
  '20261030110000_packaged_product_attributes.sql',
  '20261030120000_flagged_packaging_rows_linkable.sql',
  '20261222120000_packaged_product_url.sql',
  '20261229130000_shopping_list.sql',
]) {
  await db.exec(await migrationText(file));
}

const PRODUCT = {
  milkAldi: ULID('PMA'),
  milkRewe: ULID('PMR'),
  coffeeAldi: ULID('PCA'),
  coffeeNetto: ULID('PCN'),
  bananas: ULID('PBN'),
  duplicate: ULID('PDP'),
};
const CARD = { milk: ULID('KMK'), coffee: ULID('KCF') };

await db.exec(`
  insert into public.app_users (email) values ('${ANNA}'), ('${BORYS}');
  insert into public.categories (name, group_name) values
    ('Молочка', 'Продукти'), ('Бакалія', 'Продукти'), ('Овочі/фрукти', 'Продукти'), ('Pfand', 'Інше')
    on conflict do nothing;
  insert into public.product_families (id, name_uk, name_en, name_de, aliases) values
    ('milk', 'Молоко', 'Milk', 'Milch', '{}'),
    ('coffee', 'Кава', 'Coffee', 'Kaffee', array['кавові зерна']),
    ('banana', 'Банани', 'Bananas', 'Bananen', '{}'),
    ('bread', 'Хліб', 'Bread', 'Brot', '{}');
  insert into public.product_variants (id, family_id, name_uk, name_en, name_de) values
    ('whole_milk', 'milk', 'Цільне', 'Whole milk', 'Vollmilch');
  insert into public.packaged_products (id, name, brand, category, product_family_id, package_size, package_unit) values
    ('${CARD.milk}', 'Testmilch 3,5 % 1 l', 'Testmarke', 'Молочка', 'milk', 1, 'l'),
    ('${CARD.coffee}', 'Testkaffee 500 g', 'Testmarke', 'Бакалія', 'coffee', 500, 'g');
  insert into public.products (id, name, store, store_product_code, category, product_family_id, packaged_product_id) values
    ('${PRODUCT.milkAldi}', 'Vollmilch', 'ALDI SÜD', '1001', 'Молочка', 'milk', '${CARD.milk}'),
    ('${PRODUCT.milkRewe}', 'Frische Milch 1L', 'REWE', null, 'Молочка', 'milk', null),
    ('${PRODUCT.coffeeAldi}', 'Kaffee Bohnen', 'ALDI SÜD', '1002', 'Бакалія', 'coffee', '${CARD.coffee}'),
    ('${PRODUCT.coffeeNetto}', 'Kaffee gemahlen 500g', 'Netto', null, 'Бакалія', 'coffee', null),
    ('${PRODUCT.bananas}', 'Bananen', 'REWE', null, 'Овочі/фрукти', 'banana', null),
    ('${PRODUCT.duplicate}', 'Vollmilch alt', 'ALDI SÜD', null, 'Молочка', 'milk', null);
`);

const day = (offset) =>
  one(`select ((now() at time zone 'Europe/Berlin')::date + $1::integer)::text`, [offset]);
const TODAY = await day(0);
const YESTERDAY = await day(-1);
const TOMORROW = await day(1);

// The Berlin wall clock, as a receipt prints it.
const berlinClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Berlin',
  dateStyle: 'short',
  timeStyle: 'short',
});
const printedNow = () => {
  const [date, time] = berlinClock.format(new Date()).split(' ');
  return { date, time };
};

let sequence = 0;
const next = (prefix) => ULID(`${prefix}${++sequence}`);

function line(overrides) {
  const price = overrides.unit_price_orig ?? 1.19;
  const qty = overrides.qty ?? 1;
  const discount = overrides.discount_orig ?? 0;
  const total = Math.round(qty * (price - discount) * 100) / 100;
  return {
    id: next('L'),
    price_id: next('S'),
    product_id: null,
    product_name: 'Etwas',
    category: 'Бакалія',
    qty,
    unit_price_orig: price,
    discount_orig: discount,
    total_orig: total,
    total_eur: total,
    consumed_by: 'shared',
    price_net: Math.round((price - discount) * 100) / 100,
    ...overrides,
  };
}

// Every save path a receipt can take, driven through the function production calls.
// Bought right now unless the test names a date; then the time is unknown by default.
function receiptJson({ id = next('R'), store = 'ALDI SÜD', date, time = null, lines, ...rest }) {
  const total = Math.round(lines.reduce((sum, item) => sum + item.total_orig, 0) * 100) / 100;
  return {
    id,
    ...(date === undefined ? printedNow() : { date, time }),
    store,
    currency: 'EUR',
    total_orig: total,
    fx_rate_eur: 1,
    total_eur: total,
    paid_by: ANNA,
    source: 'manual',
    ...rest,
  };
}

async function saveInBrowser(options) {
  const receipt = receiptJson(options);
  await as(
    options.by ?? ANNA,
    `select public.save_receipt_bundle($1::jsonb, $2::jsonb, '[]', '[]', $3::jsonb, $4)`,
    [
      JSON.stringify(receipt),
      JSON.stringify(options.lines),
      JSON.stringify(options.enrichments ?? []),
      options.replace ?? false,
    ],
  );
  return receipt.id;
}

async function saveByImport(finalizer, options) {
  const receipt = receiptJson(options);
  const fileId = next('F');
  const batchId = next('B');
  await q('insert into public.receipt_import_batches (id, paid_by) values ($1, $2)', [
    batchId,
    ANNA,
  ]);
  await q(
    `insert into public.receipt_import_files (id, batch_id, storage_path, manual_json)
     values ($1, $2, $3, $4)`,
    [
      fileId,
      batchId,
      finalizer === 'finalize_receipt_import' ? `x/${fileId}.jpg` : null,
      finalizer === 'finalize_receipt_import' ? null : '{}',
    ],
  );
  const [{ result }] = await asServiceRole(
    `select public.${finalizer}($1, 1, $2::jsonb, $3::jsonb, '{}'::jsonb) as result`,
    [
      fileId,
      JSON.stringify(receipt),
      JSON.stringify(options.lines.map((item) => ({ ...item, product_candidate_id: next('N') }))),
    ],
  );
  assert.equal(result.status, 'saved');
  return receipt.id;
}

async function addItem(fields, by = ANNA) {
  const id = next('W');
  const entries = Object.entries({ id, title: 'Покупка', ...fields });
  await as(
    by,
    `insert into public.shopping_list_items (${entries.map(([name]) => name).join(', ')})
     values (${entries.map((_, index) => `$${index + 1}`).join(', ')})`,
    entries.map(([, value]) => value),
  );
  return id;
}

const item = async (id) =>
  (await q('select * from public.shopping_list_items where id = $1', [id]))[0];
const statusOf = async (id) => (await item(id)).status;
const berlin = (date, time) =>
  one(`select (($1 || ' ' || $2)::timestamp at time zone 'Europe/Berlin')::text`, [date, time]);
const updateItem = (id, changes, expected = {}, by = ANNA) =>
  as(by, 'select public.update_shopping_item($1, $2::jsonb, $3::jsonb)', [
    id,
    JSON.stringify(changes),
    JSON.stringify(expected),
  ]);
const action = async (id, name, receiptId = null, by = ANNA) =>
  (
    await as(by, 'select public.apply_shopping_item_action($1, $2, $3) as status', [
      id,
      name,
      receiptId,
    ])
  )[0].status;
const overview = async (by = ANNA) =>
  (await as(by, 'select public.shopping_list_overview() as data'))[0].data;
const overviewItem = async (id) => (await overview()).items.find((row) => row.id === id);
// Today's receipts of an earlier block would be offered to the next block's items.
const clearList = () =>
  db.exec('delete from public.shopping_list_items; delete from public.receipts;');

const MILK_LINE = (overrides = {}) =>
  line({
    product_id: PRODUCT.milkAldi,
    product_name: 'Vollmilch',
    store_product_code: '1001',
    category: 'Молочка',
    unit_price_orig: 1.19,
    ...overrides,
  });

try {
  // ── 1. Access ─────────────────────────────────────────────────────────────
  const TABLES = [
    'shopping_list_items',
    'shopping_store_preferences',
    'store_opening_hours',
    'store_hours_exceptions',
    'shopping_advice',
  ];
  for (const table of TABLES) {
    assert.equal(
      await one(`select relrowsecurity from pg_class where oid = $1::regclass`, [
        `public.${table}`,
      ]),
      true,
      `${table} has RLS`,
    );
    for (const privilege of ['select', 'insert', 'update', 'delete']) {
      assert.equal(
        await one(`select has_table_privilege('anon', $1, $2)`, [`public.${table}`, privilege]),
        false,
        `anon has no ${privilege} on ${table}`,
      );
    }
  }
  assert.equal(
    await one(
      `select has_table_privilege('authenticated', 'public.shopping_list_items', 'delete')`,
    ),
    false,
    'removing is a status, not a delete',
  );
  for (const [signature, authenticated] of [
    ['shopping_list_overview()', true],
    ['search_shopping_products(text, integer)', true],
    ['update_shopping_item(text, jsonb, jsonb)', true],
    ['apply_shopping_item_action(text, text, text)', true],
    ['save_shopping_advice(text, text, timestamptz, jsonb)', false],
  ]) {
    const [grants] = await q(
      `select has_function_privilege('anon', $1, 'execute') as anon,
              has_function_privilege('authenticated', $1, 'execute') as authenticated,
              has_function_privilege('service_role', $1, 'execute') as service_role`,
      [`public.${signature}`],
    );
    assert.deepEqual(grants, { anon: false, authenticated, service_role: true }, signature);
  }

  const milkItem = await addItem({ title: 'Молоко', product_family_id: 'milk' });
  assert.equal((await item(milkItem)).added_by, ANNA, 'who added it comes from the session');
  await expectFailure(addItem({ title: 'Чуже', added_by: BORYS }), { code: '42501' });
  await expectFailure(addItem({ title: 'Чуже' }, OUTSIDER), { code: '42501' });
  assert.deepEqual(await as(OUTSIDER, 'select id from public.shopping_list_items'), []);
  assert.deepEqual((await overview(OUTSIDER)).items, [], 'a signed-in stranger sees nothing');
  await expectFailure(
    as(OUTSIDER, `select public.apply_shopping_item_action($1, 'buy')`, [milkItem]),
    { code: 'P0002' },
  );
  assert.equal((await overview(BORYS)).items.length, 1, 'the partner sees the same list');

  // ── 2. Constraints ────────────────────────────────────────────────────────
  const invalid = [
    [{ title: '   ' }, 'blank title'],
    [{ product_family_id: 'milk', product_id: PRODUCT.milkAldi }, 'two links'],
    [{ unit: 'kg' }, 'a unit without a quantity'],
    [{ quantity: 0 }, 'zero quantity'],
    [{ target_price: -1 }, 'negative target'],
    [{ target_price_basis: 'dozen' }, 'unknown basis'],
    [{ status: 'later' }, 'unknown status'],
    [{ status: 'bought' }, 'bought without a time'],
  ];
  for (const [fields, why] of invalid) {
    await expectFailure(addItem(fields), { code: '23514' }, why);
  }
  await expectFailure(
    as(
      ANNA,
      `insert into public.store_opening_hours (store, weekday, opens_at, closes_at)
              values ('REWE', 1, '20:00', '08:00')`,
    ),
    { code: '23514' },
  );
  await expectFailure(
    as(
      ANNA,
      `insert into public.store_opening_hours (store, weekday, closed, opens_at)
              values ('REWE', 7, true, '08:00')`,
    ),
    { code: '23514' },
  );
  await expectFailure(
    as(ANNA, `insert into public.shopping_store_preferences values ('milk', array['  '])`),
    { code: '23514' },
  );

  // ── 3. Canonical store names, upserts through the triggers ────────────────
  const spelled = await addItem({ title: 'Сік', preferred_store: 'Aldi Süd' });
  assert.equal((await item(spelled)).preferred_store, 'ALDI SÜD');
  await as(
    ANNA,
    `insert into public.shopping_store_preferences (product_family_id, stores, note)
     values ('coffee', array['Netto Marken-Discount', 'aldi süd', 'Aldi', ' '], 'смак')`,
  );
  assert.deepEqual(
    await one(
      `select stores from public.shopping_store_preferences where product_family_id = 'coffee'`,
    ),
    ['Netto', 'ALDI SÜD'],
    'order kept, spellings of one store collapse',
  );
  for (const closes of ['20:00', '24:00']) {
    await as(
      BORYS,
      `insert into public.store_opening_hours (store, weekday, opens_at, closes_at)
       values ('aldi süd', 1, '07:00', $1)
       on conflict (store, weekday) do update set closes_at = excluded.closes_at`,
      [closes],
    );
  }
  await as(
    ANNA,
    `insert into public.store_opening_hours (store, weekday, closed) values ('ALDI SÜD', 7, true)`,
  );
  await as(
    ANNA,
    `insert into public.store_hours_exceptions (id, store, date, closed, note)
     values ($1, null, $2, true, 'Свято'), ($3, 'Aldi', $2, true, null)`,
    [ULID('X1'), TOMORROW, ULID('X2')],
  );
  await expectFailure(
    as(ANNA, `insert into public.store_hours_exceptions (id, store, date) values ($1, null, $2)`, [
      ULID('X3'),
      TOMORROW,
    ]),
    { code: '23505' },
  );
  await as(
    ANNA,
    `insert into public.store_hours_exceptions (id, store, date) values ($1, 'REWE', $2)`,
    [ULID('X4'), YESTERDAY],
  );
  const settings = await overview();
  assert.deepEqual(settings.opening_hours, [
    { store: 'ALDI SÜD', weekday: 1, closed: false, opens_at: '07:00', closes_at: '24:00' },
    { store: 'ALDI SÜD', weekday: 7, closed: true, opens_at: null, closes_at: null },
  ]);
  assert.deepEqual(
    settings.hours_exceptions.map(({ store, date, note }) => ({ store, date, note })),
    [
      { store: null, date: TOMORROW, note: 'Свято' },
      { store: 'ALDI SÜD', date: TOMORROW, note: null },
    ],
    'past exceptions are left out',
  );
  assert.equal(settings.preferences[0].family_name, 'Кава');
  assert.deepEqual(settings.preferences[0].stores, ['Netto', 'ALDI SÜD']);
  await clearList();

  // ── 4. Crossing off through every save path ───────────────────────────────
  const SAVE_PATHS = {
    manual: (options) => saveInBrowser(options),
    photo: (options) => saveInBrowser({ ...options, source: 'photo' }),
    import: (options) => saveByImport('finalize_receipt_import', options),
    'pasted JSON': (options) => saveByImport('finalize_pasted_json_import', options),
  };
  for (const [path, save] of Object.entries(SAVE_PATHS)) {
    const family = await addItem({ title: 'Молоко', product_family_id: 'milk' });
    const product = await addItem({ title: 'Молоко', product_id: PRODUCT.milkAldi });
    const card = await addItem({
      title: 'Молоко',
      packaged_product_id: CARD.milk,
      status: 'waiting',
    });
    const freeText = await addItem({ title: 'Vollmilch' });
    const other = await addItem({ title: 'Кава', product_family_id: 'coffee' });
    const receiptId = await save({
      // A total of its own, so the importers do not see a duplicate of the previous path.
      lines: [MILK_LINE(), line({ unit_price_orig: 3 + sequence / 100 })],
    });
    for (const id of [family, product, card]) {
      const row = await item(id);
      assert.equal(row.status, 'bought', `${path}: crossed off`);
      assert.equal(row.bought_source, 'receipt');
      assert.equal(row.bought_receipt_id, receiptId);
      assert.equal(row.bought_by, null);
    }
    assert.equal((await item(card)).previous_status, 'waiting');
    assert.equal(await statusOf(freeText), 'needed', `${path}: free text is never guessed`);
    assert.equal(await statusOf(other), 'needed', `${path}: other families stay`);
    await clearList();
  }

  // ── 5. What does not count as a purchase of the item ──────────────────────
  {
    const id = await addItem({ title: 'Молоко', product_family_id: 'milk' });
    await saveInBrowser({ date: YESTERDAY, lines: [MILK_LINE()] });
    assert.equal(await statusOf(id), 'needed', 'a receipt older than the item');
    await saveInBrowser({ lines: [MILK_LINE({ unit_price_orig: -1.19 })] });
    assert.equal(await statusOf(id), 'needed', 'a refund');
    await saveInBrowser({ lines: [MILK_LINE(), MILK_LINE({ unit_price_orig: -1.19 })] });
    assert.equal(await statusOf(id), 'needed', 'punched in and voided');
    await saveByImport('finalize_receipt_import', {
      lines: [
        MILK_LINE(),
        MILK_LINE({ unit_price_orig: -1.19 }),
        line({ unit_price_orig: 7.77, product_name: 'Anderes' }),
      ],
    });
    assert.equal(await statusOf(id), 'needed', 'voided, with the lines inserted one by one');
    assert.equal((await overviewItem(id)).suggested_purchase, null);
    await saveInBrowser({ date: TOMORROW, lines: [MILK_LINE()] });
    assert.equal(await statusOf(id), 'bought', 'dated after the day it was added');
    await clearList();
  }

  // ── 6. A weaker match is a question, not a change ─────────────────────────
  {
    const waiting = await addItem({
      title: 'Кава',
      product_family_id: 'coffee',
      status: 'waiting',
    });
    const exact = await addItem({
      title: 'Kaffee',
      product_id: PRODUCT.coffeeNetto,
      status: 'waiting',
    });
    const coffee = (overrides) =>
      line({
        product_id: PRODUCT.coffeeAldi,
        product_name: 'Kaffee Bohnen',
        unit_price_orig: 5.49,
        ...overrides,
      });
    const receiptId = await saveInBrowser({ lines: [coffee()] });
    assert.equal(await statusOf(waiting), 'waiting', 'family match while waiting for a discount');
    assert.equal(await statusOf(exact), 'waiting', 'another product of the same family');
    assert.deepEqual((await overviewItem(waiting)).suggested_purchase, {
      receipt_id: receiptId,
      store: 'ALDI SÜD',
      date: TODAY,
      product_name: 'Kaffee Bohnen',
    });
    assert.equal((await overviewItem(exact)).suggested_purchase.receipt_id, receiptId);

    assert.equal(await action(exact, 'dismiss', receiptId), 'waiting');
    assert.equal((await overviewItem(exact)).suggested_purchase, null, '"no" is remembered');
    await saveInBrowser({ id: receiptId, replace: true, source: 'edit', lines: [coffee()] });
    assert.equal((await overviewItem(exact)).suggested_purchase, null, 'also after an edit');

    assert.equal(await action(waiting, 'buy', receiptId, BORYS), 'bought');
    const bought = await item(waiting);
    assert.deepEqual(
      [bought.bought_source, bought.bought_by, bought.bought_receipt_id],
      ['manual', BORYS, receiptId],
    );
    const second = await saveInBrowser({
      store: 'Netto',
      lines: [
        line({
          product_id: PRODUCT.coffeeNetto,
          product_name: 'Kaffee gemahlen',
          category: 'Бакалія',
        }),
      ],
    });
    assert.equal((await item(exact)).bought_receipt_id, second, 'the very product: automatic');
    await clearList();
  }

  // ── 7. Edits and undo ─────────────────────────────────────────────────────
  {
    const id = await addItem({ title: 'Молоко', product_family_id: 'milk' });
    const receiptId = await saveInBrowser({ lines: [line({ product_name: 'Unlesbar' })] });
    assert.equal(await statusOf(id), 'needed');
    await saveInBrowser({ id: receiptId, replace: true, source: 'edit', lines: [MILK_LINE()] });
    assert.equal(await statusOf(id), 'bought', 'an edit that names the product counts');

    await saveInBrowser({
      id: receiptId,
      replace: true,
      source: 'edit',
      lines: [MILK_LINE(), line({})],
    });
    assert.equal((await item(id)).bought_receipt_id, receiptId, 'rewriting lines keeps the link');

    assert.equal(await action(id, 'restore'), 'needed');
    const undone = await item(id);
    assert.deepEqual(
      [undone.bought_at, undone.bought_source, undone.bought_receipt_id, undone.previous_status],
      [null, null, null, null],
    );
    assert.equal(await action(id, 'restore', null, BORYS), 'needed', 'a second tap does nothing');
    assert.deepEqual((await item(id)).dismissed_receipt_ids, [receiptId]);
    await saveInBrowser({ id: receiptId, replace: true, source: 'edit', lines: [MILK_LINE()] });
    assert.equal(await statusOf(id), 'needed', 'the same receipt never crosses it off again');
    assert.equal((await overviewItem(id)).suggested_purchase, null);

    const nextReceipt = await saveInBrowser({ lines: [MILK_LINE()] });
    assert.equal((await item(id)).bought_receipt_id, nextReceipt, 'another receipt does');

    // The receipt can go; the item stays bought, only without a link.
    await q('delete from public.receipts where id = $1', [nextReceipt]);
    const orphan = await item(id);
    assert.deepEqual([orphan.status, orphan.bought_receipt_id], ['bought', null]);

    assert.equal(await action(id, 'restore'), 'needed');
    assert.equal(await action(id, 'remove'), 'removed');
    assert.equal(await action(id, 'buy'), 'removed', 'a removed item is not bought by a late tap');
    assert.equal(await overviewItem(id), undefined);
    assert.equal(await action(id, 'restore'), 'needed');
    await expectFailure(action(id, 'burn'), { code: '22023' });
    await expectFailure(action(id, 'dismiss'), { code: '22023' });
    await clearList();
  }

  // ── 7a. A receipt that was there before the item only asks ────────────────
  {
    const morning = await saveInBrowser({ lines: [MILK_LINE()] });
    const id = await addItem({ title: 'Молоко', product_family_id: 'milk' });
    assert.equal((await overviewItem(id)).suggested_purchase.receipt_id, morning);
    await saveInBrowser({ id: morning, replace: true, source: 'edit', lines: [MILK_LINE()] });
    assert.equal(await statusOf(id), 'needed', 'a later typo fix does not take it off the list');
    await saveInBrowser({ lines: [MILK_LINE()] });
    assert.equal(await statusOf(id), 'bought');
    await clearList();
  }

  // ── 7b. The purchase must not be earlier than the item, whenever it is scanned ─
  {
    const added = await day(-3);
    const createdAt = await berlin(added, '18:00:30');
    const links = [
      { product_family_id: 'milk' },
      { product_id: PRODUCT.milkAldi },
      { packaged_product_id: CARD.milk },
    ];
    const cases = [
      [added, '09:00', 'needed'],
      [added, '17:59', 'needed'],
      // Could have been before or after: a question.
      [added, null, 'needed'],
      // A receipt has no seconds: the same minute counts as "not before".
      [added, '18:00', 'bought'],
      [added, '20:15', 'bought'],
      [await day(-2), null, 'bought'],
      [await day(-2), '08:00', 'bought'],
    ];
    for (const save of [saveInBrowser, (o) => saveByImport('finalize_receipt_import', o)]) {
      for (const [date, time, expected] of cases) {
        const ids = [];
        for (const link of links) {
          ids.push(await addItem({ title: 'Молоко', ...link, created_at: createdAt }));
        }
        const receiptId = await save({ date, time, lines: [MILK_LINE()] });
        for (const id of ids) {
          assert.equal(await statusOf(id), expected, `bought ${date} ${time}`);
          assert.equal(
            (await overviewItem(id)).suggested_purchase?.receipt_id,
            expected === 'needed' ? receiptId : undefined,
            `an unclear purchase is asked about: ${date} ${time}`,
          );
        }
        await clearList();
      }
    }

    // The clock goes back at 03:00 on 25 October 2026: 23:30 is still that day.
    const autumn = await addItem({
      title: 'Молоко',
      product_family_id: 'milk',
      created_at: '2026-10-25T22:00:00Z',
    });
    await saveInBrowser({ date: '2026-10-25', time: '22:59', lines: [MILK_LINE()] });
    assert.equal(await statusOf(autumn), 'needed', '22:59 is before 23:00 winter time');
    await saveInBrowser({ date: '2026-10-25', time: '23:00', lines: [MILK_LINE()] });
    assert.equal(await statusOf(autumn), 'bought');
    await clearList();

    const id = await addItem({
      title: 'Молоко',
      product_family_id: 'milk',
      created_at: createdAt,
    });
    const receiptId = await saveInBrowser({ date: added, time: '09:00', lines: [MILK_LINE()] });
    assert.equal(await statusOf(id), 'needed');
    await q('update public.receipts set time = $1 where id = $2', ['19:00', receiptId]);
    assert.equal((await item(id)).bought_receipt_id, receiptId, 'a corrected time counts');
    await clearList();
  }

  // ── 7c. Back on the list: what was bought before says nothing any more ────
  {
    const longAgo = await berlin(await day(-10), '10:00');
    const before = await day(-5);
    const edit = (id, date, time) =>
      saveInBrowser({
        id,
        date,
        time,
        replace: true,
        source: 'edit',
        lines: [MILK_LINE(), line({})],
      });
    const milk = { title: 'Молоко', product_family_id: 'milk', created_at: longAgo };

    for (const leave of ['receipt', 'remove']) {
      const id = await addItem(milk);
      if (leave === 'remove') await action(id, 'remove');
      const first = await saveInBrowser({ date: before, time: '12:00', lines: [MILK_LINE()] });
      const second = await saveInBrowser({ lines: [MILK_LINE()] });
      assert.equal(await statusOf(id), leave === 'remove' ? 'removed' : 'bought');
      assert.equal((await item(id)).reopened_at, null);

      assert.equal(await action(id, 'restore'), 'needed');
      const { reopened_at: reopenedAt } = await item(id);
      assert.ok(reopenedAt, `${leave}: restoring is remembered`);
      assert.equal(await action(id, 'restore'), 'needed');
      assert.deepEqual((await item(id)).reopened_at, reopenedAt, 'a second tap changes nothing');

      assert.equal((await overviewItem(id)).suggested_purchase, null, 'nothing old is offered');
      await edit(first, before, '12:00');
      const { date, time } = printedNow();
      await edit(second, date, time);
      // Bought before the undo, scanned after it.
      await saveInBrowser({ date: await day(-4), time: '12:00', lines: [MILK_LINE()] });
      assert.equal(await statusOf(id), 'needed', `${leave}: older receipts stay out of it`);
      assert.equal((await overviewItem(id)).suggested_purchase, null);

      const later = await saveInBrowser({ lines: [MILK_LINE()] });
      assert.equal((await item(id)).bought_receipt_id, later, 'the next purchase counts');
      await clearList();
    }

    // Waiting for a discount -> needed now.
    const waiting = await addItem({ ...milk, status: 'waiting' });
    const discounted = await saveInBrowser({ date: before, time: '12:00', lines: [MILK_LINE()] });
    assert.equal((await overviewItem(waiting)).suggested_purchase.receipt_id, discounted);
    await updateItem(waiting, { title: 'Молоко 1 л', quantity: 2 });
    assert.equal((await item(waiting)).reopened_at, null, 'other fields do not reopen');
    await updateItem(waiting, { status: 'needed' }, { status: 'waiting' });
    const urgent = (await item(waiting)).reopened_at;
    assert.ok(urgent);
    assert.equal((await overviewItem(waiting)).suggested_purchase, null);
    await edit(discounted, before, '12:00');
    assert.equal(await statusOf(waiting), 'needed', 'an old receipt cannot settle it now');
    await updateItem(waiting, { status: 'needed' }, { status: 'waiting' });
    assert.deepEqual((await item(waiting)).reopened_at, urgent, 'a repeated request');
    await updateItem(waiting, { status: 'waiting' }, { status: 'needed' });
    assert.deepEqual((await item(waiting)).reopened_at, urgent, 'waiting again is not more urgent');
    await clearList();

    // Tied to another product.
    const links = [
      { product_family_id: 'milk' },
      { product_id: PRODUCT.milkAldi },
      { packaged_product_id: CARD.milk },
    ];
    for (const link of links) {
      const id = await addItem({ title: 'Щось до кави', created_at: longAgo });
      const old = await saveInBrowser({ date: before, time: '12:00', lines: [MILK_LINE()] });
      await updateItem(id, link);
      const tied = (await item(id)).reopened_at;
      assert.ok(tied, JSON.stringify(link));
      await updateItem(id, link);
      assert.deepEqual((await item(id)).reopened_at, tied, 'the same link again');
      assert.equal((await overviewItem(id)).suggested_purchase, null);
      await edit(old, before, '12:00');
      assert.equal(await statusOf(id), 'needed');
      await saveInBrowser({ lines: [MILK_LINE()] });
      assert.equal(await statusOf(id), 'bought');
      await clearList();
    }
  }

  // ── 8. The product is identified after the receipt was saved ──────────────
  {
    const card = await addItem({ title: 'Молоко', packaged_product_id: CARD.milk });
    const receiptId = await saveInBrowser({
      store: 'REWE',
      lines: [line({ product_id: PRODUCT.milkRewe, product_name: 'Frische Milch 1L' })],
    });
    assert.equal(await statusOf(card), 'needed', 'the REWE label has no card yet');
    assert.equal((await overviewItem(card)).suggested_purchase.receipt_id, receiptId);
    await as(ANNA, 'update public.products set packaged_product_id = $1 where id = $2', [
      CARD.milk,
      PRODUCT.milkRewe,
    ]);
    assert.equal((await item(card)).bought_receipt_id, receiptId, 'linked to the card later');
    await q('update public.products set packaged_product_id = null where id = $1', [
      PRODUCT.milkRewe,
    ]);

    const corrected = await addItem({ title: 'Хліб', product_family_id: 'bread' });
    const wrong = line({ product_name: 'Unklar' });
    const wrongReceipt = await saveInBrowser({ lines: [wrong] });
    assert.equal(await statusOf(corrected), 'needed');
    await as(
      ANNA,
      `select public.correct_purchase_classification($1, $2, 'Testbrot', 'Бакалія', 'bread', null, false)`,
      [wrong.id, ULID('PBROT')],
    );
    assert.equal((await item(corrected)).bought_receipt_id, wrongReceipt, 'a corrected line');
    await clearList();
  }

  // ── 9. Merging duplicate products keeps the link ──────────────────────────
  {
    const id = await addItem({ title: 'Молоко', product_id: PRODUCT.duplicate });
    const [{ result }] = await as(ANNA, 'select public.merge_products($1, $2, false) as result', [
      PRODUCT.milkAldi,
      PRODUCT.duplicate,
    ]);
    assert.equal(result.status, 'merged');
    assert.equal((await item(id)).product_id, PRODUCT.milkAldi);
    assert.equal((await item(id)).reopened_at, null, 'still the same thing to buy');
    await saveInBrowser({ lines: [MILK_LINE()] });
    assert.equal(await statusOf(id), 'bought');
    await clearList();
  }

  // ── 10. A failure here never costs a receipt ──────────────────────────────
  {
    const id = await addItem({ title: 'Молоко', product_family_id: 'milk' });
    const definition = await one(
      `select pg_get_functiondef('public.cross_off_shopping_items(text[])'::regprocedure)`,
    );
    await db.exec(`
      create or replace function public.cross_off_shopping_items(p_receipt_ids text[])
      returns integer language plpgsql as $$ begin raise exception 'broken'; end; $$;
    `);
    const warnings = [];
    const receipt = receiptJson({ lines: [MILK_LINE()] });
    await db.query(
      `select public.save_receipt_bundle($1::jsonb, $2::jsonb)`,
      [JSON.stringify(receipt), JSON.stringify([MILK_LINE()])],
      { onNotice: (notice) => warnings.push(notice.message) },
    );
    assert.equal(
      await one('select count(*)::int from public.items where receipt_id = $1', [receipt.id]),
      1,
      'the receipt is saved',
    );
    assert.match(warnings.join('\n'), /crossing off after INSERT on receipts failed: broken/);
    const imported = await saveByImport('finalize_receipt_import', {
      lines: [MILK_LINE(), line({ unit_price_orig: 8.88 })],
    });
    assert.equal(
      await one('select count(*)::int from public.receipts where id = $1', [imported]),
      1,
    );
    assert.equal(await statusOf(id), 'needed');
    assert.ok((await overviewItem(id)).suggested_purchase, 'the missed purchase is still offered');
    await db.exec(definition);
    await clearList();
  }

  // ── 11. Prices ────────────────────────────────────────────────────────────
  {
    const old = await day(-200);
    const lastWeek = await day(-7);
    const save = (store, date, lines, extra = {}) =>
      saveInBrowser({ store, date, lines, ...extra });
    const coffee = (overrides) =>
      line({ product_id: PRODUCT.coffeeAldi, product_name: 'Kaffee Bohnen', ...overrides });

    await save('ALDI SÜD', old, [coffee({ unit_price_orig: 4.99 })]);
    await save('ALDI SÜD', lastWeek, [
      coffee({ unit_price_orig: 5.49, discount_orig: 1 }),
      // Everything below would be a fake "lowest price".
      coffee({ unit_price_orig: -2 }),
      coffee({ unit_price_orig: 5.49, discount_orig: 5.49 }),
      line({
        product_id: PRODUCT.coffeeAldi,
        product_name: 'Pfand',
        category: 'Pfand',
        unit_price_orig: 0.25,
      }),
    ]);
    // Newest of all, but only a coupon.
    await save('ALDI SÜD', YESTERDAY, [coffee({ unit_price_orig: -0.5 })]);
    await save('Netto', old, [
      line({
        product_id: PRODUCT.coffeeNetto,
        product_name: 'Kaffee gemahlen 500g',
        unit_price_orig: 3.99,
      }),
    ]);
    // A family line without a product row still has a price.
    await save('REWE', lastWeek, [
      line({
        product_name: 'Kaffee lose',
        product_family_id: 'coffee',
        unit_price_orig: 12.5,
        qty: 0.25,
      }),
      line({ product_id: PRODUCT.bananas, product_name: 'Bananen', unit_price_orig: 1.79, qty: 1 }),
    ]);
    await save('REWE', old, [
      line({
        product_id: PRODUCT.bananas,
        product_name: 'Bananen',
        unit_price_orig: 1.99,
        qty: 0.745,
      }),
    ]);

    const family = await addItem({ title: 'Кава', product_family_id: 'coffee' });
    const row = await overviewItem(family);
    assert.deepEqual(
      row.prices.map((price) => [price.store, price.date, price.unit_price, price.paid_unit_price]),
      [
        ['ALDI SÜD', lastWeek, 5.49, 4.49],
        ['REWE', lastWeek, 12.5, 12.5],
        ['Netto', old, 3.99, 3.99],
      ],
    );
    const [aldi, rewe, netto] = row.prices;
    assert.deepEqual([aldi.package_size, aldi.package_unit], [500, 'g'], 'size from the card');
    assert.equal(aldi.sold_by_weight, false);
    assert.deepEqual([rewe.product_id, rewe.sold_by_weight], [null, true]);
    assert.deepEqual([netto.package_size, netto.package_unit], [null, null]);

    const bananas = await addItem({ title: 'Банани', product_id: PRODUCT.bananas });
    const [price] = (await overviewItem(bananas)).prices;
    assert.equal(price.unit_price, 1.79);
    assert.equal(price.sold_by_weight, true, 'exactly 1 kg, but weighed before');

    const nothing = await addItem({ title: 'Хліб', product_family_id: 'bread' });
    assert.deepEqual((await overviewItem(nothing)).prices, [], 'no data is an empty list');

    // The overview shape other parts rely on.
    const page = await overview();
    const keys = [
      'advice',
      'generated_at',
      'hours_exceptions',
      'items',
      'opening_hours',
      'preferences',
      'stores',
    ];
    assert.deepEqual(new Set(Object.keys(page)), new Set(keys));
    assert.deepEqual(page.stores, ['ALDI SÜD', 'REWE', 'Netto']);
    assert.deepEqual(row.link, { kind: 'family', name: 'Кава', store: null });
    assert.deepEqual([row.status, row.previous_status, row.bought_receipt], ['needed', null, null]);
    assert.deepEqual((await overviewItem(bananas)).link, {
      kind: 'product',
      name: 'Bananen',
      store: 'REWE',
    });
    assert.equal((await overviewItem(bananas)).family_name, 'Банани');
    const [{ data: forAgent }] = await asServiceRole(
      'select public.shopping_list_overview() as data',
    );
    assert.equal(forAgent.items.length, page.items.length, 'the agent sees the same list');
    // The receipts stay: the search below looks for products that were bought.
    await q('delete from public.shopping_list_items');
  }

  // ── 12. Two editors ───────────────────────────────────────────────────────
  {
    const id = await addItem({ title: 'Кава', quantity: 1, unit: 'pcs' });
    const update = (by, changes, expected) => updateItem(id, changes, expected, by);
    await update(ANNA, { note: '  у зернах ' }, { note: null });
    await update(
      BORYS,
      { quantity: 2, preferred_store: 'aldi' },
      { quantity: 1, preferred_store: null },
    );
    const merged = await item(id);
    assert.deepEqual(
      [merged.note, merged.quantity, merged.preferred_store],
      ['у зернах', '2.000', 'ALDI SÜD'],
      'different fields from the same starting point both survive',
    );
    await expectFailure(
      update(ANNA, { quantity: 5, title: 'Нова' }, { quantity: 1, title: 'Кава' }),
      {
        code: 'PT409',
      },
    );
    assert.deepEqual([(await item(id)).title, (await item(id)).quantity], ['Кава', '2.000']);
    await update(ANNA, { quantity: 2 }, { quantity: 1 });
    await update(
      ANNA,
      { status: 'waiting', product_family_id: 'coffee', target_price: 4.5, note: null },
      { status: 'needed', product_family_id: null, target_price: null, note: 'у зернах' },
    );
    const linked = await item(id);
    assert.deepEqual(
      [linked.status, linked.product_family_id, linked.target_price, linked.note],
      ['waiting', 'coffee', '4.50', null],
    );
    await expectFailure(update(ANNA, { added_by: BORYS }), { code: '22023' });
    await expectFailure(update(ANNA, { status: 'bought' }), { code: '22023' });
    await action(id, 'buy');
    await expectFailure(update(BORYS, { status: 'needed' }), { code: 'PT409' });
    await q('delete from public.shopping_list_items');
  }

  // ── 12a. Stores are compared by what they are called now ──────────────────
  {
    const id = await addItem({ title: 'Кава', preferred_store: 'Netto' });
    await q(
      `update public.store_name_patterns set canonical_name = 'Netto Neu' where canonical_name = 'Netto'`,
    );
    assert.equal((await item(id)).preferred_store, 'Netto', 'a rename does not touch the list');
    const shown = (await overviewItem(id)).preferred_store;
    assert.equal(shown, 'Netto Neu');
    await updateItem(id, { preferred_store: 'aldi' }, { preferred_store: shown });
    assert.equal((await item(id)).preferred_store, 'ALDI SÜD');
    await updateItem(id, { preferred_store: 'aldi' }, { preferred_store: shown });
    await expectFailure(
      updateItem(id, { preferred_store: 'REWE' }, { preferred_store: shown }, BORYS),
      { code: 'PT409' },
    );
    await updateItem(id, { preferred_store: null }, { preferred_store: 'Aldi Süd' });
    assert.equal((await item(id)).preferred_store, null);
    await q(
      `update public.store_name_patterns set canonical_name = 'Netto' where canonical_name = 'Netto Neu'`,
    );
    await q('delete from public.shopping_list_items');
  }

  // ── 13. Search ────────────────────────────────────────────────────────────
  {
    const search = async (text, by = ANNA) =>
      (await as(by, 'select * from public.search_shopping_products($1)', [text])).map(
        (row) => `${row.kind}:${row.name}`,
      );
    assert.deepEqual(await search('кав'), [
      'family:Кава',
      'card:Testkaffee 500 g',
      'product:Kaffee gemahlen 500g',
    ]);
    assert.deepEqual(await search('kaffee netto'), ['product:Kaffee gemahlen 500g']);
    assert.deepEqual(await search('молоко'), [], 'never bought in this data set');
    assert.deepEqual(await search('  '), []);
    assert.deepEqual(await search('100%'), []);
    assert.deepEqual(await search('кава', OUTSIDER), []);
  }

  // ── 14. Advice ────────────────────────────────────────────────────────────
  {
    const save = (id, body, until, items = '[]') =>
      asServiceRole(`select public.save_shopping_advice($1, $2, now() + $3::interval, $4::jsonb)`, [
        id,
        body,
        until,
        items,
      ]);
    await save('advice-1', 'Стара порада', '-1 hour');
    assert.equal((await overview()).advice, null, 'expired');
    await save('advice-2', 'Спершу ALDI', '1 day', '[{"text":"Молоко","store":"ALDI SÜD"}]');
    const { advice } = await overview();
    assert.equal(advice.body, 'Спершу ALDI');
    assert.deepEqual(advice.items, [{ text: 'Молоко', store: 'ALDI SÜD' }]);
    await save('advice-2', 'Виправлено', '10 years');
    assert.equal((await overview()).advice.body, 'Виправлено');
    assert.equal(
      await one(
        `select valid_until < now() + interval '32 days' from public.shopping_advice where id = 'advice-2'`,
      ),
      true,
    );
    await expectFailure(save('advice-3', 'x', '1 day', '{}'), { code: '23514' });
    await expectFailure(save('advice-3', 'x'.repeat(4001), '1 day'), { code: '23514' });
    await expectFailure(as(ANNA, `select public.save_shopping_advice('a', 'b', now(), '[]')`), {
      code: '42501',
    });
    for (let index = 0; index < 35; index += 1) await save(`bulk-${index}`, 'Порада', '1 day');
    assert.equal(await one('select count(*)::int from public.shopping_advice'), 30);
  }

  console.log('shopping list SQL: all checks passed');
} finally {
  await db.close();
}
