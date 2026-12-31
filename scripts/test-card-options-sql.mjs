// Groups of card options (ADR-0041) on the real schema: choosing per unit, the
// shares behind a line, editing, merging, the queues, and the agent's side with undo.

import assert from 'node:assert/strict';
import { ULID, asUser, scalar } from './lib/pglite-app-schema.mjs';
import { applyMigration, createDatabaseBefore } from './lib/pglite-full-schema.mjs';

const MIGRATION = '20261231100000_product_card_options.sql';
const OWNER = 'a@example.com';
const STRANGER = 'c@example.com';
const pid = (n) => ULID(`P${n}`);
const cid = (n) => ULID(`C${n}`);
const iid = (n) => ULID(`J${n}`);
const rid = (n) => ULID(`R${n}`);
const RUN = ULID('RUN1');

const db = await createDatabaseBefore(MIGRATION);
const one = (sql, params = []) => scalar(db, sql, params);

async function agentValue(sql, params = []) {
  await db.exec('set role service_role');
  try {
    return Object.values((await db.query(sql, params)).rows[0])[0];
  } finally {
    await db.exec('reset role').catch(() => {});
  }
}
async function fails(promise, pattern, code) {
  await assert.rejects(promise, (error) => {
    assert.match(String(error.message), pattern);
    if (code) assert.equal(error.code, code);
    return true;
  });
}

const addCard = (n, extra = {}) =>
  db.query(
    `insert into public.packaged_products (id, name, category, nutrition_basis, energy_kcal)
     values ($1, $2, 'Солодке', $3, $4)`,
    [cid(n), `Riegel Sorte ${n}`, extra.basis ?? 'per_100_g', extra.kcal ?? 500 + n],
  );
const addProduct = (n, name, store = 'Shop A') =>
  db.query(
    `insert into public.products (id, name, store, category) values ($1, $2, $3, 'Солодке')`,
    [pid(n), name, store],
  );
const addItem = (n, receipt, product, qty, total = qty) =>
  db.query(
    `insert into public.items
       (id, receipt_id, product_id, product_name, category, qty, unit_price_orig,
        total_orig, total_eur, consumed_by)
     values ($1, $2, $3, 'Riegel', 'Солодке', $4, $5, $6, $6, 'shared')`,
    [iid(n), receipt, product, qty, total < 0 ? -1 : 1, total],
  );
const group = (product, cards, { batch = 'web-group-1', dryRun = false } = {}) =>
  agentValue('select public.group_agent_cards($1, $2, $3, $4)', [product, cards, batch, dryRun]);
const undo = (batch, dryRun = false) =>
  agentValue('select public.undo_agent_card_batch($1, $2)', [batch, dryRun]);
const choose = (item, choices, email = OWNER) =>
  asUser(db, email, 'select public.set_item_card_choices($1, $2::jsonb)', [
    item,
    JSON.stringify(choices.map(([card, qty]) => ({ card_id: card, qty }))),
  ]);
const shares = async (item) =>
  (
    await asUser(
      db,
      OWNER,
      `select packaged_product_id, qty::float8 as qty, source from public.v_item_card_shares
        where item_id = $1 order by source, packaged_product_id`,
      [item],
    )
  ).rows.map((row) => [row.packaged_product_id, row.qty, row.source]);
const optionsOf = async (product) =>
  (
    await db.query(
      `select packaged_product_id as id from public.product_card_options
        where product_id = $1 order by 1`,
      [product],
    )
  ).rows.map((row) => row.id);
const inQueue = (product) =>
  one('select count(*)::int from public.search_packaging_candidates() where product_id = $1', [
    product,
  ]);

try {
  await db.exec(`
    insert into public.app_users (email) values ('${OWNER}');
    insert into public.categories (name, group_name) values ('Солодке', 'Продукти')
      on conflict do nothing;
    grant usage on schema extensions to anon, authenticated, service_role;
    alter role service_role bypassrls;
  `);
  await applyMigration(db, MIGRATION);
  await db.query(`insert into public.agent_runs (id) values ($1)`, [RUN]);
  await db.query(
    `insert into public.receipts
       (id, date, store, currency, total_orig, fx_rate_eur, total_eur, paid_by, source)
     values ($1, current_date - 1, 'Shop A', 'EUR', 10, 1, 10, $2, 'photo')`,
    [rid(1), OWNER],
  );
  for (const n of [1, 2, 3, 4, 5, 6]) await addCard(n);
  await addProduct(1, 'Riegel');
  await addProduct(2, 'Keks');
  await addProduct(3, 'Saft');
  await addItem(1, rid(1), pid(1), 3);
  await addItem(2, rid(1), pid(2), 1);
  await addItem(3, rid(1), pid(3), 1);

  // ── The agent makes a group; the product leaves every queue ───────────────
  await db.query(
    `insert into public.photo_requests (id, product_id, reason) values ($1, $2, 'Є кілька смаків')`,
    [ULID('Q1'), pid(1)],
  );
  await db.query(
    `insert into public.product_lookup_log (product_id, source, outcome, note)
     values ($1, 'shop.example.com', 'ambiguous', '1) Sorte 1 2) Sorte 2')`,
    [pid(1)],
  );
  const listed = await agentValue(
    `select lookups from public.agent_products_without_card(p_query => 'riegel')`,
  );
  assert.equal(listed[0].note, '1) Sorte 1 2) Sorte 2', 'the candidates are readable');
  assert.equal(await inQueue(pid(1)), 1);

  await fails(group(pid(1), [cid(1)]), /2 to 30/, 'PT400');
  await fails(group(pid(1), [cid(1), 'nope']), /Card nope not found/, 'PT404');
  await fails(group('nope', [cid(1), cid(2)]), /Product nope not found/, 'PT404');
  await fails(group(pid(1), [cid(1), cid(2)], { batch: 'X' }), /batch must/, 'PT400');
  assert.deepEqual((await group(pid(1), [cid(1), cid(2)], { dryRun: true })).added, [
    cid(1),
    cid(2),
  ]);
  assert.deepEqual(await optionsOf(pid(1)), [], 'a dry run writes nothing');

  await group(pid(1), [cid(1), cid(2), cid(3)]);
  assert.deepEqual(await group(pid(1), [cid(3), cid(4)]), {
    product_id: pid(1),
    product_name: 'Riegel',
    dry_run: false,
    added: [cid(4)],
    already: [cid(3)],
    group_size: 4,
  });
  assert.equal(
    await one(`select used::int from public.agent_daily_usage where kind = 'links'`),
    4,
    'every new card of a group counts against the daily links',
  );
  assert.equal(await inQueue(pid(1)), 0);
  assert.equal(
    await one('select count(*)::int from public.agent_products_todo() where product_id = $1', [
      pid(1),
    ]),
    0,
  );
  assert.equal(await one(`select status from public.photo_requests`), 'done');
  await db.query(`update public.products set packaged_product_id = $1 where id in ($2, $3)`, [
    cid(6),
    pid(2),
    pid(3),
  ]);
  assert.equal(
    await one('select public.receipt_needs_packaging_cards($1)', [rid(1)]),
    false,
    'a receipt whose products have a card or a group wakes nobody',
  );
  await fails(group(pid(2), [cid(1), cid(2)]), /already belongs to card/, 'PT409');
  await db.query('update public.products set packaged_product_id = null where id in ($1, $2)', [
    pid(2),
    pid(3),
  ]);
  await db.query(`update public.products set packaging_not_applicable = true where id = $1`, [
    pid(3),
  ]);
  await fails(group(pid(3), [cid(1), cid(2)]), /needs no card/, 'PT409');

  // One flavour in the groups of two products.
  await group(pid(2), [cid(4), cid(5)]);
  const found = await agentValue(
    `select products from public.search_agent_cards(p_query => 'sorte 4')`,
  );
  assert.deepEqual(
    found.map((row) => [row.name, row.one_of_group]),
    [
      ['Keks', true],
      ['Riegel', true],
    ],
  );

  // ── Shares: chosen units, the rest evenly ─────────────────────────────────
  assert.deepEqual(
    await shares(iid(1)),
    [1, 2, 3, 4].map((n) => [cid(n), 0.75, 'average']),
  );
  await choose(iid(1), [[cid(1), 2]]);
  assert.deepEqual(await shares(iid(1)), [
    ...[1, 2, 3, 4].map((n) => [cid(n), 0.25, 'average']),
    [cid(1), 2, 'chosen'],
  ]);
  await choose(iid(1), [
    [cid(1), 2],
    [cid(2), 1],
  ]);
  assert.deepEqual(await shares(iid(1)), [
    [cid(1), 2, 'chosen'],
    [cid(2), 1, 'chosen'],
  ]);
  await fails(choose(iid(1), [[cid(1), 4]]), /More units chosen/);
  await fails(choose(iid(1), [[cid(6), 1]]), /not one of the options/);
  await fails(choose(iid(1), [[cid(1), -1]]), /qty_check/);
  await fails(choose(iid(1), [[cid(1), 1]], STRANGER), /not found/);
  assert.equal((await shares(iid(1))).length, 2, 'a refused choice changes nothing');
  assert.deepEqual(
    (await asUser(db, STRANGER, 'select * from public.v_item_card_shares')).rows,
    [],
  );
  assert.deepEqual(
    (await asUser(db, STRANGER, 'select * from public.product_card_options')).rows,
    [],
  );

  // A usual card stands in for the units nobody chose, and only for those.
  await choose(iid(1), [[cid(2), 1]]);
  await db.query('update public.products set packaged_product_id = $1 where id = $2', [
    cid(3),
    pid(1),
  ]);
  assert.deepEqual(await shares(iid(1)), [
    [cid(2), 1, 'chosen'],
    [cid(3), 2, 'linked'],
  ]);
  await db.query('update public.products set packaged_product_id = null where id = $1', [pid(1)]);
  assert.equal(await inQueue(pid(1)), 0, 'without a usual card the group is still there');

  // A refund is no purchase; a product without any card has no shares.
  await addItem(4, rid(1), pid(1), 1, -1);
  assert.deepEqual(await shares(iid(4)), []);
  assert.deepEqual(await shares(iid(3)), []);

  // ── Editing the receipt replaces the item rows, the choice moves along ────
  const edit = async (items) => {
    const receipt = await one('select to_jsonb(r) from public.receipts r where id = $1', [rid(1)]);
    const result = await asUser(
      db,
      OWNER,
      'select public.save_receipt_bundle($1::jsonb, $2::jsonb, p_replace => true) as r',
      [
        JSON.stringify({ ...receipt, source: 'edit' }),
        JSON.stringify(
          items.map(([id, replaces, product, qty]) => ({
            id,
            replaces_item_id: replaces,
            product_id: product,
            product_name: 'Riegel',
            raw_product_name: 'Riegel',
            category: 'Солодке',
            qty,
            unit_price_orig: 1,
            total_orig: qty,
            total_eur: qty,
            consumed_by: 'shared',
          })),
        ),
      ],
    );
    return result.rows[0].r;
  };
  await choose(iid(1), [
    [cid(1), 2],
    [cid(2), 1],
  ]);
  assert.equal(
    (
      await edit([
        [iid(11), iid(1), pid(1), 4],
        [iid(12), null, pid(1), 1],
        [iid(13), iid(2), pid(2), 1],
      ])
    ).items_count,
    3,
  );
  assert.deepEqual((await shares(iid(11))).slice(-2), [
    [cid(1), 2, 'chosen'],
    [cid(2), 1, 'chosen'],
  ]);
  assert.equal((await shares(iid(12))).length, 4, 'a new line starts without a choice');
  // Two units left of three chosen: nobody can say which one was wrong.
  await edit([[iid(21), iid(11), pid(1), 2]]);
  assert.deepEqual(
    (await shares(iid(21))).map((row) => row[2]),
    ['average', 'average', 'average', 'average'],
  );

  // The line turns out to be another product: a choice that does not fit is ignored.
  await choose(iid(21), [[cid(1), 1]]);
  await db.query('update public.items set product_id = $1 where id = $2', [pid(2), iid(21)]);
  assert.deepEqual(await shares(iid(21)), [
    [cid(4), 1, 'average'],
    [cid(5), 1, 'average'],
  ]);
  await db.query('update public.items set product_id = $1 where id = $2', [pid(1), iid(21)]);
  assert.equal((await shares(iid(21))).at(-1)[2], 'chosen');

  // ── Merging duplicates ────────────────────────────────────────────────────
  const merge = async (keep, drop, resolution = {}, dryRun = false) =>
    (
      await asUser(db, OWNER, 'select public.merge_products($1, $2, $3, $4::jsonb) as r', [
        keep,
        drop,
        dryRun,
        JSON.stringify(resolution),
      ])
    ).rows[0].r;
  const unmerge = (log) => asUser(db, OWNER, 'select public.unmerge_product($1::bigint)', [log]);

  await addProduct(4, 'Riegel neu');
  await group(pid(4), [cid(4), cid(5)], { batch: 'web-group-2' });
  await addItem(5, rid(1), pid(4), 1);
  await choose(iid(5), [[cid(5), 1]]);
  const joined = await merge(pid(1), pid(4));
  assert.equal(joined.status, 'merged');
  assert.deepEqual(await optionsOf(pid(1)), [1, 2, 3, 4, 5].map(cid));
  assert.deepEqual(await shares(iid(5)), [[cid(5), 1, 'chosen']]);
  await unmerge(joined.log_id);
  assert.deepEqual(await optionsOf(pid(1)), [1, 2, 3, 4].map(cid));
  assert.deepEqual(await optionsOf(pid(4)), [cid(4), cid(5)]);
  assert.deepEqual(await shares(iid(5)), [[cid(5), 1, 'chosen']]);
  assert.equal(
    await one(
      'select count(*)::int from public.product_card_options where product_id = $1 and agent_batch = $2',
      [pid(4), 'web-group-2'],
    ),
    2,
    'the batch is still known, so its undo still works',
  );

  // The survivor without a group takes the whole one over.
  await addProduct(5, 'Riegel alt');
  const taken = await merge(pid(5), pid(4));
  assert.deepEqual(await optionsOf(pid(5)), [cid(4), cid(5)]);
  await unmerge(taken.log_id);
  assert.deepEqual(await optionsOf(pid(5)), []);

  // A group against a card, or against «Без упаковки», is for a person to decide.
  await db.query('update public.products set packaged_product_id = $1 where id = $2', [
    cid(6),
    pid(5),
  ]);
  assert.equal((await merge(pid(5), pid(4), {}, true)).conflicts[0].field, 'packaged_product_id');
  await fails(merge(pid(5), pid(4)), /unresolved blocking conflicts/);
  const asGroup = await merge(pid(5), pid(4), { packaged_product_id: 'drop' });
  assert.equal(asGroup.result.packaged_product_id, null);
  await unmerge(asGroup.log_id);
  await db.query(
    'update public.products set packaged_product_id = null, packaging_not_applicable = true where id = $1',
    [pid(5)],
  );
  assert.equal((await merge(pid(5), pid(4), {}, true)).conflicts[0].field, 'packaged_product_id');

  // ── The other writers of a card ───────────────────────────────────────────
  const save = (id, links, batch = 'web-group-3') =>
    agentValue('select public.save_agent_card($1, $2::jsonb, $3, $4, $5, $6)', [
      id,
      JSON.stringify({
        id: id ?? ULID('CNEW'),
        name: 'Neue Sorte 90 g',
        category: 'Солодке',
        product_url: 'https://shop.example.com/neu',
        allergens: [],
        allergen_traces: [],
        review_notes: [],
        attributes: {},
        import_source: 'edge-function',
        created_at: '2026-12-31T10:00:00Z',
        updated_at: '2026-12-31T10:00:00Z',
      }),
      links,
      'web',
      batch,
      RUN,
    ]);
  await fails(save(null, [pid(4)]), /has a group of cards/, 'PT409');
  await addProduct(6, 'Brot nach Gewicht');
  await group(pid(6), [cid(1), cid(2)], { batch: 'web-group-3' });
  await addItem(6, rid(1), pid(6), 0.5);
  assert.equal(
    await one(
      `select count(*)::int from public.apply_packaging_exclusion_rule(true) where product_id = $1`,
      [pid(6)],
    ),
    0,
    'the bulk rule leaves a group alone',
  );

  // ── Undo ──────────────────────────────────────────────────────────────────
  const created = (await save(null, [])).card_id;
  await group(pid(6), [created], { batch: 'web-group-3' });
  const preview = await undo('web-group-3', true);
  assert.deepEqual(
    preview.ungrouped.map((row) => row.product_id),
    [pid(6)],
  );
  assert.deepEqual(
    preview.removed.map((row) => row.card_id),
    [created],
  );
  assert.equal((await optionsOf(pid(6))).length, 3, 'a preview changes nothing');

  // Once a person has chosen from the group, it stays, and so do its cards.
  await choose(iid(6), [[created, 0.5]]);
  const kept = await undo('web-group-3');
  assert.deepEqual(kept.ungrouped, []);
  assert.equal(kept.groups_kept[0].reason, 'chosen_by_hand');
  assert.equal(kept.kept[0].reason, 'in_a_group');
  assert.equal((await optionsOf(pid(6))).length, 3);

  await choose(iid(6), []);
  const undone = await undo('web-group-3');
  assert.equal(undone.ungrouped.length, 1);
  assert.equal(undone.removed.length, 1);
  assert.deepEqual(await optionsOf(pid(6)), []);
  assert.equal(await inQueue(pid(6)), 1, 'the product waits for a card again');
  assert.equal(
    await one(
      `select outcome from public.product_lookup_log where product_id = $1 order by id desc limit 1`,
      [pid(6)],
    ),
    'undone',
  );
  assert.equal(
    await one('select count(*)::int from public.packaged_products where id in ($1, $2)', [
      cid(1),
      cid(2),
    ]),
    2,
    'cards of others are never removed',
  );
  assert.deepEqual((await undo('web-group-3')).ungrouped, [], 'a repeat finds nothing');

  // One card left over from another batch would not be a group.
  await group(pid(6), [cid(1), cid(2)], { batch: 'web-group-4' });
  await group(pid(6), [cid(3)], { batch: 'web-group-5' });
  await undo('web-group-4');
  assert.deepEqual(await optionsOf(pid(6)), []);

  // ── Deleting a card takes it out of groups and choices ────────────────────
  await choose(iid(21), [[cid(1), 1]]);
  await asUser(db, OWNER, 'delete from public.packaged_products where id = $1', [cid(1)]);
  assert.deepEqual(
    await shares(iid(21)),
    [2, 3, 4].map((n) => [cid(n), 0.6666666666666666, 'average']),
  );

  // ── Grants ────────────────────────────────────────────────────────────────
  await fails(
    asUser(db, OWNER, `select public.group_agent_cards($1, array[$2, $3], 'web-x-1')`, [
      pid(6),
      cid(2),
      cid(3),
    ]),
    /permission denied/,
  );
  await fails(
    asUser(db, OWNER, `update public.item_card_choices set qty = 1`),
    /permission denied/,
  );
  // PostgREST would take a key made of the two foreign keys for a many-to-many link
  // and refuse the existing embed packaged_products(products(count)) as ambiguous.
  assert.equal(
    await one(`select array_length(conkey, 1) from pg_constraint
                where conrelid = 'public.product_card_options'::regclass and contype = 'p'`),
    1,
  );
  console.log('Card options SQL: all checks passed.');
} finally {
  await db.close();
}
