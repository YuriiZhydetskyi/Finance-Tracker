import {
  SUMMARY_NUTRIENT_KEYS,
  spendingShare,
  type NutritionSummary,
  type SummaryNutrientKey,
} from '@finance-tracker/domain';
import { NUTRIENT_LABELS, SUB_NUTRIENTS, nutrientText, shareText } from '../labels';

type Props = Readonly<{ totals: NutritionSummary['totals']; days: number | null }>;

const HEADLINE: readonly SummaryNutrientKey[] = [
  'energy_kcal',
  'protein_g',
  'fat_g',
  'carbohydrate_g',
];
const SECOND: readonly SummaryNutrientKey[] = ['sugars_g', 'salt_g'];

const perDay = (total: number | null, days: number | null) =>
  total === null || days === null ? null : total / days;

/** The period's figures and their daily average. */
export function NutrientFigures({ totals, days }: Props) {
  const card = (key: SummaryNutrientKey, size: string) => (
    <li key={key} className="rounded-md border border-slate-200 bg-white p-3">
      <h3 className="text-xs font-medium text-slate-500">{NUTRIENT_LABELS[key]}</h3>
      <p className={`${size} font-semibold tabular-nums text-slate-900`}>
        {nutrientText(key, perDay(totals.nutrients[key].total, days))}
      </p>
      <p className="text-xs tabular-nums text-slate-500">
        за період {nutrientText(key, totals.nutrients[key].total)}
      </p>
    </li>
  );

  return (
    <section aria-label="Харчова цінність" className="space-y-3">
      <h2 className="text-sm font-semibold text-slate-900">
        У середньому на день{days === null ? '' : `, днів у періоді: ${String(days)}`}
      </h2>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {HEADLINE.map((key) => card(key, 'text-2xl'))}
      </ul>
      <ul className="grid grid-cols-2 gap-3">{SECOND.map((key) => card(key, 'text-lg'))}</ul>
      <div className="overflow-x-auto rounded-md border border-slate-200 bg-white p-4">
        <table className="w-full text-sm" aria-label="Усі показники">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="py-2 pr-3 font-medium">Показник</th>
              <th className="px-2 py-2 text-right font-medium">За день</th>
              <th className="px-2 py-2 text-right font-medium">За період</th>
              <th className="py-2 pl-2 text-right font-medium">Є дані</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {SUMMARY_NUTRIENT_KEYS.map((key) => (
              <tr key={key}>
                <th
                  scope="row"
                  className={`py-2 pr-3 text-left ${SUB_NUTRIENTS.has(key) ? 'pl-4 font-normal text-slate-600' : 'font-medium'}`}
                >
                  {NUTRIENT_LABELS[key]}
                </th>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">
                  {nutrientText(key, perDay(totals.nutrients[key].total, days))}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">
                  {nutrientText(key, totals.nutrients[key].total)}
                </td>
                <td className="whitespace-nowrap py-2 pl-2 text-right tabular-nums text-slate-600">
                  {shareText(spendingShare(totals.nutrients[key].known_eur, totals.eur))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">
          «Є дані»: для якої частини витрат відомий цей показник.
        </p>
      </div>
    </section>
  );
}
