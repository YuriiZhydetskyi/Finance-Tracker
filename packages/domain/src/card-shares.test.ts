import { describe, expect, it } from 'vitest';
import { nutritionOfShares, type ShareCard } from './card-shares';

function card(id: string, overrides: Partial<ShareCard> = {}): ShareCard {
  return {
    id,
    nutrition_basis: 'per_100_g',
    energy_kj: null,
    energy_kcal: null,
    fat_g: null,
    saturated_fat_g: null,
    carbohydrate_g: null,
    sugars_g: null,
    fibre_g: null,
    protein_g: null,
    salt_g: null,
    allergens: [],
    allergen_traces: [],
    ...overrides,
  };
}

describe('nutritionOfShares', () => {
  it('averages an unchosen purchase evenly', () => {
    const result = nutritionOfShares([
      { card: card('a', { energy_kcal: 500, salt_g: 0.1 }), qty: 0.5 },
      { card: card('b', { energy_kcal: 560, salt_g: 0.2 }), qty: 0.5 },
    ]);
    expect(result.by_basis).toHaveLength(1);
    expect(result.by_basis[0]).toMatchObject({
      basis: 'per_100_g',
      cards: 2,
      nutrients: {
        energy_kcal: { value: 530, known_cards: 2 },
        salt_g: { value: 0.15, known_cards: 2 },
      },
    });
  });

  it('weighs chosen units, and counts a card once when it is also in the average', () => {
    const a = card('a', { energy_kcal: 500 });
    const b = card('b', { energy_kcal: 600 });
    const result = nutritionOfShares([
      { card: a, qty: 2 },
      { card: a, qty: 0.5 },
      { card: b, qty: 0.5 },
    ]);
    expect(result.cards).toBe(2);
    expect(result.by_basis[0]!.nutrients.energy_kcal).toEqual({ value: 516.7, known_cards: 2 });
  });

  it('leaves a missing value out instead of taking it for zero', () => {
    const result = nutritionOfShares([
      { card: card('a', { fat_g: 30, fibre_g: 0 }), qty: 1 },
      { card: card('b', { fat_g: null, fibre_g: 4 }), qty: 1 },
      { card: card('c', { nutrition_basis: null }), qty: 1 },
    ]);
    expect(result.cards_without_nutrition).toBe(1);
    expect(result.by_basis[0]!.cards).toBe(2);
    expect(result.by_basis[0]!.nutrients.fat_g).toEqual({ value: 30, known_cards: 1 });
    expect(result.by_basis[0]!.nutrients.fibre_g).toEqual({ value: 2, known_cards: 2 });
    expect(result.by_basis[0]!.nutrients.protein_g).toEqual({ value: null, known_cards: 0 });
  });

  it('keeps per 100 g and per 100 ml apart', () => {
    const result = nutritionOfShares([
      { card: card('a', { energy_kcal: 100 }), qty: 1 },
      { card: card('b', { nutrition_basis: 'per_100_ml', energy_kcal: 40 }), qty: 1 },
    ]);
    expect(
      result.by_basis.map((entry) => [entry.basis, entry.nutrients.energy_kcal.value]),
    ).toEqual([
      ['per_100_g', 100],
      ['per_100_ml', 40],
    ]);
  });

  it('unites allergens and says which depend on the card', () => {
    const { allergens } = nutritionOfShares([
      { card: card('a', { allergens: ['milk', 'nuts'], allergen_traces: ['gluten'] }), qty: 1 },
      { card: card('b', { allergens: ['milk'], allergen_traces: ['nuts', 'gluten'] }), qty: 1 },
    ]);
    expect(allergens).toEqual({ always: ['milk'], sometimes: ['nuts'], traces: ['gluten'] });
  });

  it('has nothing to say about nothing', () => {
    expect(nutritionOfShares([])).toEqual({
      cards: 0,
      cards_without_nutrition: 0,
      by_basis: [],
      allergens: { always: [], sometimes: [], traces: [] },
    });
  });
});
