// The shape public.nutrition_summary() returns (ADR-0042) and what the page derives
// from it. The database does the summing; nothing here turns an unknown into a zero.

import { z } from 'zod';
import { NUTRITION_BASES } from './nutrition';
import { ISO_DATE_SCHEMA } from './schemas';
import { addDaysIso, daysBetweenIso } from './time';

/** The nutrients a purchase is summed by, in the order they are read. */
export const SUMMARY_NUTRIENT_KEYS = [
  'energy_kcal',
  'protein_g',
  'fat_g',
  'saturated_fat_g',
  'carbohydrate_g',
  'sugars_g',
  'fibre_g',
  'salt_g',
] as const;
export type SummaryNutrientKey = (typeof SUMMARY_NUTRIENT_KEYS)[number];

export type NutrientSum = {
  /** Kilocalories or grams; null when nothing in the group states it. */
  total: number | null;
  /** How much of the group's spending the total covers. */
  known_eur: number;
};
export type NutrientSums = Record<SummaryNutrientKey, NutrientSum>;

const NutrientSumsSchema = z
  .record(z.string(), z.object({ total: z.number().nullable(), known_eur: z.number() }))
  .transform(
    (sums) =>
      Object.fromEntries(
        SUMMARY_NUTRIENT_KEYS.map((key) => [key, sums[key] ?? { total: null, known_eur: 0 }]),
      ) as NutrientSums,
  );

const BUCKET_SHAPE = {
  eur: z.number(),
  counted_eur: z.number(),
  /** No card behind the line. */
  no_card_eur: z.number(),
  /** A card that states no nutrition. */
  no_nutrition_eur: z.number(),
  /** Nutrition is there, the amount bought is not: pieces, no size, another unit. */
  no_amount_eur: z.number(),
  nutrients: NutrientSumsSchema,
};

export const NutritionSummarySchema = z.object({
  totals: z.object({
    ...BUCKET_SHAPE,
    first_date: ISO_DATE_SCHEMA.nullable(),
    last_date: ISO_DATE_SCHEMA.nullable(),
  }),
  months: z.array(z.object({ ...BUCKET_SHAPE, month: z.string() })),
  categories: z.array(z.object({ ...BUCKET_SHAPE, category: z.string() })),
  cards: z.array(
    z.object({
      card_id: z.string(),
      name: z.string(),
      brand: z.string().nullable(),
      basis: z.enum(NUTRITION_BASES),
      /** Grams or millilitres bought, by the basis. */
      amount: z.number(),
      eur: z.number(),
      nutrients: NutrientSumsSchema,
    }),
  ),
});
export type NutritionSummary = z.infer<typeof NutritionSummarySchema>;
/** Spending and nutrients of one group: a month, a category or the whole period. */
export type NutritionBucket = Omit<NutritionSummary['months'][number], 'month'>;
export type NutritionCard = NutritionSummary['cards'][number];

export function parseNutritionSummary(value: unknown): NutritionSummary {
  return NutritionSummarySchema.parse(value);
}

/** A part of the spending as 0..1; null when nothing was spent. */
export function spendingShare(part_eur: number, whole_eur: number): number | null {
  return whole_eur > 0 ? Math.min(1, part_eur / whole_eur) : null;
}

/**
 * Days a daily average is taken over: the chosen period, ending no later than today.
 * A period without a start begins at the first purchase. Null when there is nothing
 * to divide by.
 */
export function averagingDays(
  range: { dateFrom?: string | undefined; dateTo?: string | undefined },
  firstPurchase: string | null,
  today: string,
): number | null {
  const start = range.dateFrom ?? firstPurchase;
  if (!start) return null;
  const end = range.dateTo !== undefined && range.dateTo < today ? range.dateTo : today;
  return start <= end ? daysBetweenIso(start, end) + 1 : null;
}

/** The part of a `YYYY-MM` month that lies inside the chosen period. */
export function monthWithin(
  month: string,
  range: { dateFrom?: string | undefined; dateTo?: string | undefined },
): { dateFrom: string; dateTo: string } {
  const first = `${month}-01`;
  const last = addDaysIso(`${addDaysIso(first, 31).slice(0, 7)}-01`, -1);
  return {
    dateFrom: range.dateFrom !== undefined && range.dateFrom > first ? range.dateFrom : first,
    dateTo: range.dateTo !== undefined && range.dateTo < last ? range.dateTo : last,
  };
}

/** The cards that brought most of one nutrient, largest first. */
export function topCards(
  cards: readonly NutritionCard[],
  nutrient: SummaryNutrientKey,
  limit: number,
): { card: NutritionCard; total: number }[] {
  return cards
    .flatMap((card) => {
      const { total } = card.nutrients[nutrient];
      return total !== null && total > 0 ? [{ card, total }] : [];
    })
    .sort((a, b) => b.total - a.total || a.card.name.localeCompare(b.card.name))
    .slice(0, limit);
}
