// Who owes whom between the two people of the household (ADR-0040).
// The database sums purchases by month, payer and mark; this turns the sums and
// the repayments typed in by hand into a balance.

import { z } from 'zod';
import { roundMoney } from './money';
import { EMAIL_LIKE_SCHEMA, ISO_DATE_SCHEMA, ULID_SCHEMA } from './schemas';
import { ulid } from './ulid';

/** The two values of `items.consumed_by` that name a person. */
export const HOUSEHOLD_SIDES = ['his', 'hers'] as const;
export type HouseholdSide = (typeof HOUSEHOLD_SIDES)[number];

export type SettlementKind = 'shared' | 'his' | 'hers' | 'custom';

export type SettlementSum = {
  month: string;
  /** Null when the receipt was paid by an account that is neither side. */
  payer_side: HouseholdSide | null;
  kind: SettlementKind;
  total_eur: number;
  /** The part of `total_eur` that is his; the rest is hers. */
  his_share_eur: number;
  items_count: number;
};

export type SettlementRepayment = {
  date: string;
  from_side: HouseholdSide;
  amount_eur: number;
};

type PerSide = Record<HouseholdSide, number>;

export type SettlementSummary = {
  paid_eur: PerSide;
  /** Bought for both, in halves. */
  shared_eur: number;
  /** Bought for one person only. */
  own_eur: PerSide;
  /** Split by other shares (`custom:N/M`). */
  custom_eur: number;
  /** What falls on each of them; adds up to what both paid. */
  share_eur: PerSide;
  /** Signed: positive means she owes him, negative that he owes her. */
  purchases_debt_eur: number;
  /** Signed the same way: what she handed him back minus what he handed her. */
  repaid_eur: number;
  balance_eur: number;
  /** Left out of everything above: paid by neither side. */
  unknown_payer_eur: number;
  unknown_payer_items: number;
};

export type Debt = { from: HouseholdSide; to: HouseholdSide; amount_eur: number };

export function summarizeSettlement(
  sums: readonly SettlementSum[],
  repayments: readonly SettlementRepayment[],
): SettlementSummary {
  const paid: PerSide = { his: 0, hers: 0 };
  const own: PerSide = { his: 0, hers: 0 };
  let shared = 0;
  let custom = 0;
  let total = 0;
  let hisShare = 0;
  let unknownPayer = 0;
  let unknownPayerItems = 0;

  for (const sum of sums) {
    if (sum.payer_side === null) {
      unknownPayer += sum.total_eur;
      unknownPayerItems += sum.items_count;
      continue;
    }
    paid[sum.payer_side] += sum.total_eur;
    total += sum.total_eur;
    hisShare += sum.his_share_eur;
    if (sum.kind === 'shared') shared += sum.total_eur;
    else if (sum.kind === 'custom') custom += sum.total_eur;
    else own[sum.kind] += sum.total_eur;
  }

  let repaid = 0;
  for (const repayment of repayments) {
    repaid += repayment.from_side === 'hers' ? repayment.amount_eur : -repayment.amount_eur;
  }

  const purchasesDebt = roundMoney(paid.his - hisShare);
  return {
    paid_eur: { his: roundMoney(paid.his), hers: roundMoney(paid.hers) },
    shared_eur: roundMoney(shared),
    own_eur: { his: roundMoney(own.his), hers: roundMoney(own.hers) },
    custom_eur: roundMoney(custom),
    share_eur: { his: roundMoney(hisShare), hers: roundMoney(total - hisShare) },
    purchases_debt_eur: purchasesDebt,
    repaid_eur: roundMoney(repaid),
    balance_eur: roundMoney(purchasesDebt - repaid),
    unknown_payer_eur: roundMoney(unknownPayer),
    unknown_payer_items: unknownPayerItems,
  };
}

/** Who has to hand money to whom for a signed balance; null when they are even. */
export function debtOf(balance_eur: number): Debt | null {
  const amount = roundMoney(Math.abs(balance_eur));
  if (amount === 0) return null;
  return balance_eur > 0
    ? { from: 'hers', to: 'his', amount_eur: amount }
    : { from: 'his', to: 'hers', amount_eur: amount };
}

/** Every `YYYY-MM` that has a purchase or a repayment, newest first. */
export function settlementMonths(
  sums: readonly SettlementSum[],
  repayments: readonly SettlementRepayment[],
): string[] {
  const months = new Set(sums.map((sum) => sum.month));
  for (const repayment of repayments) months.add(repayment.date.slice(0, 7));
  return [...months].sort((a, b) => b.localeCompare(a));
}

export const SettlementPaymentSchema = z
  .object({
    id: ULID_SCHEMA,
    date: ISO_DATE_SCHEMA,
    paid_by: EMAIL_LIKE_SCHEMA,
    paid_to: EMAIL_LIKE_SCHEMA,
    amount_eur: z.number().positive(),
    note: z.string().nullable(),
  })
  .refine((payment) => payment.paid_by !== payment.paid_to, {
    message: 'A repayment goes from one person to the other',
    path: ['paid_to'],
  });

export type SettlementPayment = z.infer<typeof SettlementPaymentSchema>;

export type SettlementPaymentInput = {
  date: string;
  paid_by: string;
  paid_to: string;
  amount_eur: number;
  note?: string | null;
};

export function makeSettlementPayment(input: SettlementPaymentInput): SettlementPayment {
  return SettlementPaymentSchema.parse({
    id: ulid(),
    date: input.date,
    paid_by: input.paid_by,
    paid_to: input.paid_to,
    amount_eur: roundMoney(input.amount_eur),
    note: input.note?.trim() || null,
  });
}
