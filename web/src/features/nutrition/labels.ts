import type { SummaryNutrientKey } from '@finance-tracker/domain';

export const NUTRIENT_LABELS: Record<SummaryNutrientKey, string> = {
  energy_kcal: 'Калорії',
  protein_g: 'Білки',
  fat_g: 'Жири',
  saturated_fat_g: 'Насичені жири',
  carbohydrate_g: 'Вуглеводи',
  sugars_g: 'Цукор',
  fibre_g: 'Клітковина',
  salt_g: 'Сіль',
};

/** Printed under the nutrient above them, as on a label. */
export const SUB_NUTRIENTS = new Set<SummaryNutrientKey>(['saturated_fat_g', 'sugars_g']);

const whole = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('uk-UA', { style: 'percent', maximumFractionDigits: 0 });

/** Kilocalories or grams, with kilograms from a thousand grams up; «—» is unknown. */
export function nutrientText(nutrient: SummaryNutrientKey, value: number | null): string {
  if (value === null) return '—';
  if (nutrient === 'energy_kcal') return `${whole.format(value)} ккал`;
  if (value >= 1000) return `${oneDecimal.format(value / 1000)} кг`;
  return `${(value >= 10 ? whole : oneDecimal).format(value)} г`;
}

export function shareText(share: number | null): string {
  return share === null ? '—' : percent.format(share);
}

export function amountText(basis: 'per_100_g' | 'per_100_ml', amount: number): string {
  const [small, large] = basis === 'per_100_g' ? ['г', 'кг'] : ['мл', 'л'];
  return amount >= 1000
    ? `${oneDecimal.format(amount / 1000)} ${large}`
    : `${whole.format(amount)} ${small}`;
}
