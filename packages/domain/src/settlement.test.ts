import { describe, expect, it } from 'vitest';
import {
  debtOf,
  makeSettlementPayment,
  settlementMonths,
  summarizeSettlement,
  type HouseholdSide,
  type SettlementKind,
  type SettlementSum,
} from './settlement';

const HIS_PART: Record<Exclude<SettlementKind, 'custom'>, number> = {
  shared: 0.5,
  his: 1,
  hers: 0,
};

function sum(
  payer_side: HouseholdSide | null,
  kind: SettlementKind,
  total_eur: number,
  his_share_eur?: number,
  month = '2026-05',
): SettlementSum {
  return {
    month,
    payer_side,
    kind,
    total_eur,
    his_share_eur: his_share_eur ?? total_eur * HIS_PART[kind === 'custom' ? 'shared' : kind],
    items_count: 1,
  };
}

const balance = (...sums: SettlementSum[]) => summarizeSettlement(sums, []).balance_eur;

describe('summarizeSettlement', () => {
  it('halves what was bought for both', () => {
    expect(balance(sum('his', 'shared', 100))).toBe(50);
    expect(balance(sum('hers', 'shared', 100))).toBe(-50);
    expect(balance(sum('his', 'shared', 100), sum('hers', 'shared', 100))).toBe(0);
  });

  it('owes nothing for what the payer bought for themself', () => {
    expect(balance(sum('his', 'his', 30), sum('hers', 'hers', 45))).toBe(0);
  });

  it('owes the whole price of what was bought for the other one', () => {
    expect(balance(sum('his', 'hers', 30))).toBe(30);
    expect(balance(sum('hers', 'his', 30))).toBe(-30);
  });

  it('splits custom shares and lets refunds and discounts count against', () => {
    expect(balance(sum('his', 'custom', 10, 3))).toBe(7);
    expect(balance(sum('his', 'shared', 20), sum('his', 'shared', -5))).toBe(7.5);
    expect(balance(sum('his', 'hers', -0.25))).toBe(-0.25);
  });

  it('breaks the money down by payer and by whose purchase it was', () => {
    const summary = summarizeSettlement(
      [
        sum('his', 'shared', 100),
        sum('his', 'his', 20),
        sum('his', 'hers', 15),
        sum('hers', 'shared', 40),
        sum('hers', 'custom', 10, 3),
      ],
      [],
    );

    expect(summary).toMatchObject({
      paid_eur: { his: 135, hers: 50 },
      shared_eur: 140,
      own_eur: { his: 20, hers: 15 },
      custom_eur: 10,
      share_eur: { his: 93, hers: 92 },
      purchases_debt_eur: 42,
      balance_eur: 42,
    });
    expect(summary.share_eur.his + summary.share_eur.hers).toBe(
      summary.paid_eur.his + summary.paid_eur.hers,
    );
  });

  it('takes cash handed back off the debt, in either direction', () => {
    const sums = [sum('his', 'shared', 100)];
    const repaid = (from_side: HouseholdSide, amount_eur: number) => ({
      date: '2026-06-01',
      from_side,
      amount_eur,
    });

    expect(summarizeSettlement(sums, [repaid('hers', 20)])).toMatchObject({
      repaid_eur: 20,
      balance_eur: 30,
    });
    expect(summarizeSettlement(sums, [repaid('hers', 80)]).balance_eur).toBe(-30);
    expect(summarizeSettlement(sums, [repaid('his', 5)])).toMatchObject({
      repaid_eur: -5,
      balance_eur: 55,
    });
  });

  it('leaves out and reports what neither of the two paid', () => {
    const summary = summarizeSettlement(
      [sum('his', 'shared', 10), sum(null, 'shared', 99), sum(null, 'his', 1)],
      [],
    );

    expect(summary).toMatchObject({
      balance_eur: 5,
      shared_eur: 10,
      unknown_payer_eur: 100,
      unknown_payer_items: 2,
    });
  });

  it('keeps cents exact across many additions', () => {
    const summary = summarizeSettlement(
      [sum('his', 'hers', 0.1), sum('his', 'hers', 0.2)],
      [{ date: '2026-05-31', from_side: 'hers', amount_eur: 0.3 }],
    );

    expect(summary.purchases_debt_eur).toBe(0.3);
    expect(summary.balance_eur).toBe(0);
    expect(debtOf(summary.balance_eur)).toBeNull();
  });
});

describe('debtOf', () => {
  it('names who hands money to whom', () => {
    expect(debtOf(12.5)).toEqual({ from: 'hers', to: 'his', amount_eur: 12.5 });
    expect(debtOf(-12.5)).toEqual({ from: 'his', to: 'hers', amount_eur: 12.5 });
    expect(debtOf(0)).toBeNull();
    expect(debtOf(-0.001)).toBeNull();
  });
});

describe('settlementMonths', () => {
  it('lists months with purchases or repayments, newest first', () => {
    expect(
      settlementMonths(
        [
          sum('his', 'shared', 1, undefined, '2026-05'),
          sum('hers', 'his', 1, undefined, '2026-07'),
        ],
        [{ date: '2026-06-02', from_side: 'hers', amount_eur: 1 }],
      ),
    ).toEqual(['2026-07', '2026-06', '2026-05']);
  });
});

describe('makeSettlementPayment', () => {
  const input = {
    date: '2026-06-02',
    paid_by: 'her@example.com',
    paid_to: 'him@example.com',
    amount_eur: 20.005,
  };

  it('rounds the amount, drops an empty note and gives the row an id', () => {
    const payment = makeSettlementPayment({ ...input, note: '  ' });

    expect(payment).toMatchObject({ amount_eur: 20.01, note: null });
    expect(payment.id).toHaveLength(26);
  });

  it('refuses an empty amount and a repayment to oneself', () => {
    expect(() => makeSettlementPayment({ ...input, amount_eur: 0.001 })).toThrow();
    expect(() => makeSettlementPayment({ ...input, amount_eur: -5 })).toThrow();
    expect(() => makeSettlementPayment({ ...input, paid_to: input.paid_by })).toThrow();
  });
});
