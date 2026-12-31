// The settlement migration on the real schema: who is which side, the monthly
// sums behind "who owes whom", and RLS on the new tables.

import assert from 'node:assert/strict';
import { applyMigration, createDatabaseBefore } from './lib/pglite-full-schema.mjs';

const MIGRATION = '20261230120000_settlement.sql';
const HIM = 'him@example.com';
const HER = 'her@example.com';
const GUEST = 'guest@example.com';
const STRANGER = 'stranger@example.com';
const ULID = (prefix) => prefix.padEnd(26, '0');

const db = await createDatabaseBefore(MIGRATION);
await applyMigration(db, MIGRATION);

async function asRole(role, email, sql, params = []) {
  await db.query(`select set_config('test.jwt', $1, false)`, [
    email ? JSON.stringify({ email }) : '',
  ]);
  await db.exec(`set role ${role}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const asUser = (email, sql, params) => asRole('authenticated', email, sql, params);
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;

async function expectFailure(promise, code, why) {
  await assert.rejects(
    promise,
    (error) => {
      assert.equal(error.code, code, `${why}: ${error.code} ${error.message}`);
      return true;
    },
    why,
  );
}

let sequence = 0;
const nextId = (prefix) => {
  sequence += 1;
  return ULID(`${prefix}${String(sequence).padStart(6, '0')}`);
};

/** A receipt whose lines are `[total_eur, consumed_by]` pairs. */
async function receipt(date, paidBy, lines) {
  const id = nextId('RCP');
  const total = lines.reduce((sum, [amount]) => sum + amount, 0);
  await db.query(
    `insert into public.receipts
       (id, date, store, currency, total_orig, fx_rate_eur, total_eur, paid_by, source)
     values ($1, $2, 'Lidl', 'EUR', $3, 1, $3, $4, 'manual')`,
    [id, date, total.toFixed(2), paidBy],
  );
  for (const [amount, consumedBy] of lines) {
    await db.query(
      `insert into public.items
         (id, receipt_id, product_name, category, qty, unit_price_orig,
          total_orig, total_eur, consumed_by)
       values ($1, $2, 'Item', 'Інше', 1, $3, $3, $3, $4)`,
      [nextId('ITM'), id, amount.toFixed(2), consumedBy],
    );
  }
  return id;
}

const breakdown = async (email, from = null) =>
  (await asUser(email, 'select * from public.settlement_breakdown($1::date)', [from])).map(
    (row) => ({
      month: row.month,
      payer_side: row.payer_side,
      kind: row.kind,
      total_eur: Number(row.total_eur),
      his_share_eur: Number(row.his_share_eur),
      items_count: row.items_count,
    }),
  );
const row = (month, payer_side, kind, total_eur, his_share_eur, items_count) => ({
  month,
  payer_side,
  kind,
  total_eur,
  his_share_eur,
  items_count,
});

await db.query(`insert into public.app_users (email) values ($1), ($2), ($3)`, [HIM, HER, GUEST]);

// ── Sides ───────────────────────────────────────────────────────────────────
await db.query(`update public.app_users set household_side = 'his' where email = $1`, [HIM]);
await db.query(`update public.app_users set household_side = 'hers' where email = $1`, [HER]);
await expectFailure(
  db.query(`update public.app_users set household_side = 'his' where email = $1`, [GUEST]),
  '23505',
  'one account per side',
);
await expectFailure(
  db.query(`update public.app_users set household_side = 'other' where email = $1`, [GUEST]),
  '23514',
  'only his or hers',
);

// ── Sums ────────────────────────────────────────────────────────────────────
await receipt('2026-04-30', HIM, [[100, 'shared']]);
const firstReceipt = await receipt('2026-05-02', HIM, [
  [10.01, 'shared'],
  [-0.25, 'shared'],
  [20, 'his'],
  [7.5, 'hers'],
  [10, 'custom:30/70'],
  [4, 'custom:1/3'],
  [3, 'custom:0/0'],
]);
await receipt('2026-05-20', HER, [
  [30, 'shared'],
  [8, 'his'],
]);
await receipt('2026-06-01', GUEST, [[5, 'shared']]);

assert.deepEqual(await breakdown(HIM, '2026-05-01'), [
  row('2026-05', 'hers', 'his', 8, 8, 1),
  row('2026-05', 'hers', 'shared', 30, 15, 1),
  // 3.00 of 10.00, 1.00 of 4.00 (a quarter) and 1.50 of 3.00 (nothing to weigh: halves).
  row('2026-05', 'his', 'custom', 17, 5.5, 3),
  row('2026-05', 'his', 'hers', 7.5, 0, 1),
  row('2026-05', 'his', 'his', 20, 20, 1),
  row('2026-05', 'his', 'shared', 9.76, 4.88, 2),
  row('2026-06', null, 'shared', 5, 2.5, 1),
]);

const withoutStart = await breakdown(HIM);
assert.deepEqual(withoutStart[0], row('2026-04', 'his', 'shared', 100, 50, 1));

// ── A corrected payer moves the whole receipt to the other side ─────────────
await db.query(`update public.receipts set paid_by = $2 where id = $1`, [firstReceipt, HER]);
assert.deepEqual(
  (await breakdown(HER, '2026-05-01')).filter((entry) => entry.payer_side === 'his'),
  [],
);

// ── RLS ─────────────────────────────────────────────────────────────────────
assert.deepEqual(await breakdown(STRANGER), []);
await expectFailure(
  () => asRole('anon', null, 'select * from public.settlement_breakdown()'),
  '42501',
  'anon cannot call the sums',
);

await db.query(`insert into public.settlement_settings (start_date) values ('2026-05-01')`);
await expectFailure(
  db.query(`insert into public.settlement_settings (id, start_date) values (false, '2026-06-01')`),
  '23514',
  'one settings row',
);
assert.equal((await asUser(HER, 'select * from public.settlement_settings')).length, 1);
assert.deepEqual(await asUser(STRANGER, 'select * from public.settlement_settings'), []);
await asUser(HER, `update public.settlement_settings set start_date = '2020-01-01'`);
assert.equal(
  (await rows(`select start_date::text as start_date from public.settlement_settings`))[0]
    .start_date,
  '2026-05-01',
  'the app cannot move the start date',
);

const pay = (email, { from = HER, to = HIM, amount = 25 } = {}) =>
  asUser(
    email,
    `insert into public.settlement_payments (id, date, paid_by, paid_to, amount_eur)
     values ($1, '2026-06-02', $2, $3, $4)`,
    [nextId('PAY'), from, to, amount],
  );
await pay(HER);
await expectFailure(pay(STRANGER), '42501', 'strangers cannot record a repayment');
await expectFailure(pay(HIM, { amount: 0 }), '23514', 'a repayment is positive');
await expectFailure(pay(HIM, { from: HIM }), '23514', 'nobody repays themselves');
assert.equal((await asUser(HIM, 'select * from public.settlement_payments')).length, 1);
assert.deepEqual(await asUser(STRANGER, 'select * from public.settlement_payments'), []);
await asUser(STRANGER, 'delete from public.settlement_payments');
assert.equal((await rows('select id from public.settlement_payments')).length, 1);
await asUser(HIM, 'delete from public.settlement_payments');
assert.equal((await rows('select id from public.settlement_payments')).length, 0);

await db.close();
console.log('settlement SQL: all checks passed');
