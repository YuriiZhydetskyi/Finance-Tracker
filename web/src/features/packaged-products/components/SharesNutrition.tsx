import {
  NUTRIENT_GRAM_KEYS,
  nutritionOfShares,
  type AveragedNutrient,
  type EuAllergen,
} from '@finance-tracker/domain';
import type { LineCardShare } from '../api/use-receipt-card-choices';
import { ALLERGEN_LABELS, GRAM_LABELS, INDENTED_NUTRIENTS } from '../utils/label-names';

type Props = Readonly<{ shares: LineCardShare[] }>;

function heading(shares: LineCardShare[], cards: number): string {
  const averaged = shares.filter((share) => share.source === 'average').length;
  if (averaged > 1) {
    const chosen = shares.some((share) => share.source === 'chosen');
    return `Середнє по варіантах: ${String(averaged)}${chosen ? ', з урахуванням вибраного' : ''}`;
  }
  return cards > 1 ? 'Середнє за вибраними варіантами' : `З картки «${shares[0]!.card.name}»`;
}

const names = (allergens: EuAllergen[]) => allergens.map((a) => ALLERGEN_LABELS[a]).join(', ');

/** Nutrition of one purchased line, always saying whether it is an average (ADR-0041). */
export function SharesNutrition({ shares }: Props) {
  if (shares.length === 0) return null;
  const nutrition = nutritionOfShares(shares);
  const { always, sometimes, traces } = nutrition.allergens;

  const cell = (nutrient: AveragedNutrient, cards: number, unit: string) => {
    if (nutrient.value == null) return '—';
    const partial = nutrient.known_cards < cards;
    return (
      <>
        {cards > 1 ? '≈ ' : ''}
        {nutrient.value} {unit}
        {partial ? (
          <span className="block text-xs text-slate-500">
            відомо для {nutrient.known_cards} з {cards}
          </span>
        ) : null}
      </>
    );
  };

  return (
    <div className="mt-3 rounded-md bg-slate-50 p-3 text-sm">
      <p className="font-medium text-slate-900">{heading(shares, nutrition.cards)}</p>
      {nutrition.by_basis.map(({ basis, cards, nutrients }) => (
        <table key={basis} className="mt-2 w-full">
          <caption className="text-left text-xs text-slate-500">
            {basis === 'per_100_g' ? 'На 100 г' : 'На 100 мл'}
            {nutrition.by_basis.length > 1 ? ` · варіантів: ${String(cards)}` : ''}
          </caption>
          <tbody className="divide-y divide-slate-200">
            <tr>
              <th scope="row" className="py-1 text-left font-medium text-slate-800">
                Енергія
              </th>
              <td className="py-1 text-right tabular-nums">
                {nutrients.energy_kcal.value == null
                  ? cell(nutrients.energy_kj, cards, 'кДж')
                  : cell(nutrients.energy_kcal, cards, 'ккал')}
              </td>
            </tr>
            {NUTRIENT_GRAM_KEYS.map((key) => (
              <tr key={key}>
                <th
                  scope="row"
                  className={`py-1 text-left ${INDENTED_NUTRIENTS.has(key) ? 'pl-4 font-normal text-slate-600' : 'font-medium text-slate-800'}`}
                >
                  {GRAM_LABELS[key]}
                </th>
                <td className="py-1 text-right tabular-nums">{cell(nutrients[key], cards, 'г')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      {nutrition.cards_without_nutrition > 0 ? (
        <p className="mt-2 text-xs text-amber-700">
          Без харчової цінності на картці: {nutrition.cards_without_nutrition} з {nutrition.cards}.
          До середнього не входять.
        </p>
      ) : null}
      {always.length > 0 ? <p className="mt-2">Алергени: {names(always)}</p> : null}
      {sometimes.length > 0 ? (
        <p className="mt-1 text-amber-800">Алергени, залежно від варіанта: {names(sometimes)}</p>
      ) : null}
      {traces.length > 0 ? (
        <p className="mt-1 text-slate-600">Можливі сліди: {names(traces)}</p>
      ) : null}
    </div>
  );
}
