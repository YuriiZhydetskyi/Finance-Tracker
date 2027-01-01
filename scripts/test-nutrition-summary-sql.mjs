// nutrition_summary (ADR-0042) on the real schema: which units become grams or
// millilitres, what stays unknown and why, flavour groups, one person's part of a
// line, the breakdowns and RLS.

import assert from 'node:assert/strict';
import { ULID, asUser } from './lib/pglite-app-schema.mjs';
import { applyMigration, createDatabaseBefore } from './lib/pglite-full-schema.mjs';

const MIGRATION = '20270101100000_nutrition_summary.sql';
const OWNER = 'a@example.com';
const STRANGER = 'c@example.com';
const pid = (n) => ULID(`P${n}`);
const cid = (n) => ULID(`C${n}`);
const iid = (n) => ULID(`J${n}`);
const rid = (n) => ULID(`R${n}`);

const db = await createDatabaseBefore(MIGRATION);

const addCard = (n, name, card = {}) => {
  const row = { id: cid(n), name, category: 'Солодке', ...card };
  const columns = Object.keys(row).join(', ');
  const places = Object.keys(row)
    .map((_, i) => `$${i + 1}`)
    .join(', ');
  return db.query(
    `insert into public.packaged_products (${columns}) values (${places})`,
    Object.values(row),
  );
};
const addProduct = (n, card) =>
  db.query(
    `insert into public.products (id, name, store, category, packaged_product_id)
     values ($1, $2, 'Shop A', 'Солодке', $3)`,
    [pid(n), `Article ${n}`, card === null ? null : cid(card)],
  );
const addItem = (n, receipt, product, { category = 'Солодке', qty = 1, eur, mark = 'shared' }) =>
  db.query(
    `insert into public.items
       (id, receipt_id, product_id, product_name, category, qty, unit_price_orig,
        total_orig, total_eur, consumed_by)
     values ($1, $2, $3, 'line', $4, $5, $6, $7, $7, $8)`,
    [
      iid(n),
      receipt,
      product === null ? null : pid(product),
      category,
      qty,
      eur < 0 ? -1 : 1,
      eur,
      mark,
    ],
  );

const summary = async ({ from = null, to = null, side = null, email = OWNER } = {}) =>
  (
    await asUser(db, email, 'select public.nutrition_summary($1::date, $2::date, $3) as summary', [
      from,
      to,
      side,
    ])
  ).rows[0].summary;

const spendingOf = (bucket) => [
  bucket.eur,
  bucket.counted_eur,
  bucket.no_card_eur,
  bucket.no_nutrition_eur,
  bucket.no_amount_eur,
];
const total = (bucket, nutrient) => bucket.nutrients[nutrient]?.total;

try {
  await db.exec(`
    insert into public.app_users (email) values ('${OWNER}');
    grant usage on schema extensions to anon, authenticated, service_role;
  `);
  await applyMigration(db, MIGRATION);

  const empty = await summary();
  assert.deepEqual(spendingOf(empty.totals), [0, 0, 0, 0, 0], 'no purchases, still a total');
  assert.deepEqual(empty.totals.nutrients, {});
  assert.deepEqual([empty.months, empty.categories, empty.cards], [[], [], []]);

  const g = (size) => ({ nutrition_basis: 'per_100_g', package_size: size, package_unit: 'g' });
  await addCard(1, 'Riegel', {
    ...g(200),
    energy_kcal: 500,
    fat_g: 20,
    carbohydrate_g: 60,
    sugars_g: 30,
    protein_g: 10,
  });
  await addCard(2, 'Käse an der Theke', {
    nutrition_basis: 'per_100_g',
    energy_kcal: 300,
    protein_g: 25,
  });
  // Kilojoules only: calories follow from them.
  await addCard(3, 'Milch 1 l', {
    nutrition_basis: 'per_100_ml',
    package_size: 1,
    package_unit: 'l',
    energy_kj: 209.2,
    protein_g: 3,
  });
  await addCard(4, 'Eier 10', {
    nutrition_basis: 'per_100_g',
    package_size: 10,
    package_unit: 'pcs',
    energy_kcal: 150,
  });
  await addCard(5, 'Eis 500 ml', {
    nutrition_basis: 'per_100_g',
    package_size: 500,
    package_unit: 'ml',
    energy_kcal: 200,
  });
  await addCard(6, 'Ohne Werte', { package_size: 100, package_unit: 'g' });
  await addCard(7, 'Fleisch im Pack', { nutrition_basis: 'per_100_g', energy_kcal: 100 });
  await addCard(8, 'Sorte A', { ...g(100), energy_kcal: 500, protein_g: 10 });
  await addCard(9, 'Sorte B', { ...g(200), energy_kcal: 250 });
  await addCard(10, 'Proteinriegel', { ...g(50), energy_kcal: 400, protein_g: 40 });

  for (const [product, card] of [
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
    [5, 5],
    [6, 6],
    [7, 7],
    [8, null],
    [9, 10],
    [10, null],
  ]) {
    await addProduct(product, card);
  }
  await db.query(
    `insert into public.product_card_options (product_id, packaged_product_id)
     values ($1, $2), ($1, $3)`,
    [pid(8), cid(8), cid(9)],
  );

  for (const [n, date] of [
    [1, '2026-11-10'],
    [2, '2026-12-15'],
  ]) {
    await db.query(
      `insert into public.receipts
         (id, date, store, currency, total_orig, fx_rate_eur, total_eur, paid_by, source)
       values ($1, $2, 'Shop A', 'EUR', 10, 1, 10, $3, 'photo')`,
      [rid(n), date, OWNER],
    );
  }

  const december = rid(2);
  await addItem(1, december, 1, { qty: 2, eur: 4 });
  await addItem(2, december, 2, { category: 'Молочка', qty: 0.5, eur: 5, mark: 'his' });
  // The same counter cheese, exactly one kilogram.
  await addItem(3, december, 2, { category: 'Молочка', qty: 1, eur: 10, mark: 'hers' });
  await addItem(4, december, 3, { category: 'Молочка', qty: 3, eur: 3, mark: 'custom:70/30' });
  await addItem(5, december, 4, { category: 'Молочка', eur: 2 });
  await addItem(6, december, 5, { eur: 3 });
  await addItem(7, december, 6, { eur: 1 });
  await addItem(8, december, 7, { category: "М'ясо/риба", eur: 6 });
  await addItem(9, december, 8, { qty: 2, eur: 4 });
  await addItem(10, december, 9, { category: 'Аптека', eur: 2.5 });
  await addItem(11, december, 10, { eur: 7 });
  await addItem(12, december, null, { eur: 1.5 });
  // Not food and no card; a refund: neither is part of the figures.
  await addItem(13, december, null, { category: 'Авто', eur: 50 });
  await addItem(14, december, 1, { eur: -2 });
  await addItem(15, rid(1), 1, { qty: 1, eur: 2 });

  // ── Amounts and reasons ───────────────────────────────────────────────────
  const dec = await summary({ from: '2026-12-01' });
  assert.deepEqual(spendingOf(dec.totals), [49, 28.5, 8.5, 1, 11]);
  assert.deepEqual([dec.totals.first_date, dec.totals.last_date], ['2026-12-15', '2026-12-15']);
  // 2×200 g, 0.5 kg, 1 kg, 3×1 l, one of each flavour (100 g and 200 g), 50 g.
  assert.equal(total(dec.totals, 'energy_kcal'), 2000 + 1500 + 3000 + 1500 + 500 + 500 + 200);
  assert.equal(total(dec.totals, 'sugars_g'), 120);
  assert.deepEqual(dec.totals.nutrients.energy_kcal, { total: 9200, known_eur: 28.5 });
  // Sorte B states no protein: its half of that line is unknown, not zero.
  assert.deepEqual(dec.totals.nutrients.protein_g, { total: 535, known_eur: 26.5 });
  assert.equal(dec.totals.nutrients.salt_g.total, null, 'nobody states salt');
  assert.equal(dec.totals.nutrients.salt_g.known_eur, 0);

  // ── Breakdowns ────────────────────────────────────────────────────────────
  assert.deepEqual(
    dec.categories.map((row) => row.category),
    ['Солодке', 'Молочка', "М'ясо/риба", 'Аптека'],
    'a non-food category is listed only for a line with nutrition',
  );
  const dairy = dec.categories[1];
  assert.deepEqual(spendingOf(dairy), [20, 18, 0, 0, 2]);
  assert.equal(total(dairy, 'energy_kcal'), 6000);

  const all = await summary();
  assert.deepEqual(
    all.months.map((row) => [row.month, row.eur, total(row, 'energy_kcal')]),
    [
      ['2026-11', 2, 1000],
      ['2026-12', 49, 9200],
    ],
  );
  assert.deepEqual((await summary({ to: '2026-11-30' })).totals.eur, 2);

  const cardOf = (result, n) => result.cards.find((card) => card.card_id === cid(n));
  assert.deepEqual(
    [cardOf(dec, 2).amount, cardOf(dec, 2).eur, cardOf(dec, 2).basis],
    [1500, 15, 'per_100_g'],
  );
  assert.deepEqual([cardOf(dec, 3).amount, cardOf(dec, 3).basis], [3000, 'per_100_ml']);
  assert.equal(total(cardOf(dec, 9), 'energy_kcal'), 500);
  assert.equal(cardOf(dec, 4), undefined, 'eggs in pieces are not counted');
  assert.equal(dec.cards.length, 6);

  // ── One person's part ─────────────────────────────────────────────────────
  const his = await summary({ from: '2026-12-01', side: 'his' });
  const hers = await summary({ from: '2026-12-01', side: 'hers' });
  assert.deepEqual(spendingOf(his.totals), [22.6, 12.35, 4.25, 0.5, 5.5]);
  assert.equal(total(his.totals, 'energy_kcal'), 4150);
  assert.equal(total(hers.totals, 'energy_kcal'), 5050);
  assert.equal(his.totals.eur + hers.totals.eur, dec.totals.eur);
  assert.equal((await summary({ side: 'nobody' })).totals.eur, 0);

  // ── Who may read ──────────────────────────────────────────────────────────
  const stranger = await summary({ email: STRANGER });
  assert.deepEqual(spendingOf(stranger.totals), [0, 0, 0, 0, 0]);
  assert.deepEqual(stranger.cards, []);
  await db.exec('set role anon');
  await assert.rejects(db.query('select public.nutrition_summary()'), /permission denied/);
  await db.exec('reset role');

  console.log('nutrition_summary: ok');
} finally {
  await db.close();
}
