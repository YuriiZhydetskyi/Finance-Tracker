import type { EuAllergen, NutrientGramKey } from '@finance-tracker/domain';

export const GRAM_LABELS: Record<NutrientGramKey, string> = {
  fat_g: 'Жири',
  saturated_fat_g: 'з них насичені',
  carbohydrate_g: 'Вуглеводи',
  sugars_g: 'з них цукри',
  fibre_g: 'Клітковина',
  protein_g: 'Білки',
  salt_g: 'Сіль',
};

export const INDENTED_NUTRIENTS = new Set<NutrientGramKey>(['saturated_fat_g', 'sugars_g']);

export const ALLERGEN_LABELS: Record<EuAllergen, string> = {
  gluten: 'глютен',
  crustaceans: 'ракоподібні',
  eggs: 'яйця',
  fish: 'риба',
  peanuts: 'арахіс',
  soybeans: 'соя',
  milk: 'молоко',
  nuts: 'горіхи',
  celery: 'селера',
  mustard: 'гірчиця',
  sesame: 'кунжут',
  sulphites: 'сульфіти',
  lupin: 'люпин',
  molluscs: 'молюски',
};
