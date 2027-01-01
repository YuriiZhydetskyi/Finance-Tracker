import { describe, expect, it } from 'vitest';
import {
  averagingDays,
  monthWithin,
  parseNutritionSummary,
  spendingShare,
  topCards,
  type NutritionCard,
} from './nutrition-summary';

const bucket = {
  eur: 10,
  counted_eur: 4,
  no_card_eur: 3,
  no_nutrition_eur: 1,
  no_amount_eur: 2,
  nutrients: { energy_kcal: { total: 900, known_eur: 4 } },
};

describe('parseNutritionSummary', () => {
  it('fills a nutrient nothing states with an unknown, not a zero', () => {
    const summary = parseNutritionSummary({
      totals: { ...bucket, first_date: '2026-12-01', last_date: '2026-12-15' },
      months: [{ ...bucket, month: '2026-12' }],
      categories: [],
      cards: [],
    });
    expect(summary.totals.nutrients.energy_kcal).toEqual({ total: 900, known_eur: 4 });
    expect(summary.totals.nutrients.salt_g).toEqual({ total: null, known_eur: 0 });
    expect(summary.months[0]?.nutrients.protein_g.total).toBeNull();
  });

  it('rejects another shape', () => {
    expect(() => parseNutritionSummary({ totals: {} })).toThrow();
  });
});

describe('spendingShare', () => {
  it('is a fraction, and unknown when nothing was spent', () => {
    expect(spendingShare(4, 10)).toBe(0.4);
    expect(spendingShare(0, 0)).toBeNull();
  });
});

describe('averagingDays', () => {
  it('counts both ends of the chosen period', () => {
    const range = { dateFrom: '2026-12-01', dateTo: '2026-12-10' };
    expect(averagingDays(range, '2026-12-05', '2027-01-01')).toBe(10);
  });

  it('stops at today', () => {
    const range = { dateFrom: '2026-12-31', dateTo: '2027-01-31' };
    expect(averagingDays(range, null, '2027-01-02')).toBe(3);
  });

  it('starts at the first purchase when the period has no start', () => {
    expect(averagingDays({}, '2026-12-23', '2027-01-01')).toBe(10);
    expect(averagingDays({}, null, '2027-01-01')).toBeNull();
  });

  it('has nothing to divide by for a period that has not begun', () => {
    expect(averagingDays({ dateFrom: '2027-02-01' }, null, '2027-01-01')).toBeNull();
  });
});

describe('monthWithin', () => {
  it('is the whole month when the period does not cut it', () => {
    expect(monthWithin('2028-02', {})).toEqual({ dateFrom: '2028-02-01', dateTo: '2028-02-29' });
    expect(monthWithin('2026-12', {}).dateTo).toBe('2026-12-31');
  });

  it('is cut by both ends of the period', () => {
    const range = { dateFrom: '2026-12-10', dateTo: '2026-12-20' };
    expect(monthWithin('2026-12', range)).toEqual(range);
  });
});

describe('topCards', () => {
  const card = (name: string, total: number | null) =>
    ({
      card_id: name,
      name,
      nutrients: { sugars_g: { total, known_eur: 1 } },
    }) as unknown as NutritionCard;

  it('ranks the cards that state the nutrient', () => {
    const cards = [card('b', 5), card('a', 5), card('c', 50), card('none', null), card('zero', 0)];
    expect(topCards(cards, 'sugars_g', 2).map((row) => [row.card.name, row.total])).toEqual([
      ['c', 50],
      ['a', 5],
    ]);
  });
});
