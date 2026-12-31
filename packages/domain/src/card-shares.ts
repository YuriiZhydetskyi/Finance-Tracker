// Nutrition of a purchased line that may stand for several cards (ADR-0041).
// The shares come from v_item_card_shares: which cards, and how many units fall to
// each. This is the only place that turns them into "per 100 g/ml".

import {
  EU_ALLERGENS,
  NUTRIENT_ENERGY_KEYS,
  NUTRIENT_GRAM_KEYS,
  NUTRITION_BASES,
  roundEnergy,
  roundNutrientGrams,
  type EuAllergen,
  type NutrientEnergyKey,
  type NutrientGramKey,
  type NutritionBasis,
} from './nutrition';

export type NutrientKey = NutrientEnergyKey | NutrientGramKey;

/** Mirrors v_item_card_shares.source. */
export type CardShareSource = 'chosen' | 'linked' | 'average';

export type ShareCard = Record<NutrientKey, number | null> & {
  id: string;
  nutrition_basis: NutritionBasis | null;
  allergens: readonly EuAllergen[];
  allergen_traces: readonly EuAllergen[];
};

export type CardShare = { card: ShareCard; qty: number };

export type AveragedNutrient = {
  value: number | null;
  /** Cards that state this nutrient; the others are left out, never counted as zero. */
  known_cards: number;
};

export type SharesNutrition = {
  cards: number;
  cards_without_nutrition: number;
  /** One entry per printed column: per 100 g and per 100 ml are never combined. */
  by_basis: {
    basis: NutritionBasis;
    cards: number;
    nutrients: Record<NutrientKey, AveragedNutrient>;
  }[];
  allergens: {
    /** Declared by every card. */
    always: EuAllergen[];
    /** Declared by some cards only: depends on which one it was. */
    sometimes: EuAllergen[];
    /** Traces declared by any card, without what is listed above. */
    traces: EuAllergen[];
  };
};

const NUTRIENT_KEYS: readonly NutrientKey[] = [...NUTRIENT_ENERGY_KEYS, ...NUTRIENT_GRAM_KEYS];

function average(cards: readonly CardShare[], key: NutrientKey): AveragedNutrient {
  let sum = 0;
  let weight = 0;
  let known_cards = 0;
  for (const { card, qty } of cards) {
    const value = card[key];
    if (value == null) continue;
    sum += value * qty;
    weight += qty;
    known_cards += 1;
  }
  const round = key === 'energy_kj' || key === 'energy_kcal' ? roundEnergy : roundNutrientGrams;
  return { value: weight > 0 ? round(sum / weight) : null, known_cards };
}

/** One entry per card, so a card both chosen and part of the average counts once. */
function mergeByCard(shares: readonly CardShare[]): CardShare[] {
  const byId = new Map<string, CardShare>();
  for (const { card, qty } of shares) {
    if (qty <= 0) continue;
    byId.set(card.id, { card, qty: (byId.get(card.id)?.qty ?? 0) + qty });
  }
  return [...byId.values()];
}

/**
 * Per-100 values weighted by units. Meant for showing; a total (grams eaten) is a sum
 * over the shares themselves, qty x package size x value, because sizes may differ.
 */
export function nutritionOfShares(shares: readonly CardShare[]): SharesNutrition {
  const cards = mergeByCard(shares);
  const declared = (allergen: EuAllergen) =>
    cards.filter(({ card }) => card.allergens.includes(allergen)).length;

  return {
    cards: cards.length,
    cards_without_nutrition: cards.filter(({ card }) => card.nutrition_basis == null).length,
    by_basis: NUTRITION_BASES.flatMap((basis) => {
      const printed = cards.filter(({ card }) => card.nutrition_basis === basis);
      if (printed.length === 0) return [];
      const nutrients = Object.fromEntries(
        NUTRIENT_KEYS.map((key) => [key, average(printed, key)]),
      ) as Record<NutrientKey, AveragedNutrient>;
      return [{ basis, cards: printed.length, nutrients }];
    }),
    allergens: {
      always: EU_ALLERGENS.filter((a) => cards.length > 0 && declared(a) === cards.length),
      sometimes: EU_ALLERGENS.filter((a) => declared(a) > 0 && declared(a) < cards.length),
      traces: EU_ALLERGENS.filter(
        (a) => declared(a) === 0 && cards.some(({ card }) => card.allergen_traces.includes(a)),
      ),
    },
  };
}
