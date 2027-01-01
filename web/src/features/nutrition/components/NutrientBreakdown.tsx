import { Link } from '@tanstack/react-router';
import {
  SUMMARY_NUTRIENT_KEYS,
  averagingDays,
  monthWithin,
  spendingShare,
  todayIso,
  topCards,
  type NutritionBucket,
  type NutritionSummary,
  type SummaryNutrientKey,
} from '@finance-tracker/domain';
import type { StatsDateRange } from '@/features/stats';
import { FIELD_LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/select-classes';
import { monthText } from '@/shared/utils/format-month';
import { NUTRIENT_LABELS, amountText, nutrientText, shareText } from '../labels';

const TOP_LIMIT = 15;

type Props = Readonly<{
  summary: NutritionSummary;
  range: StatsDateRange;
  nutrient: SummaryNutrientKey;
  onNutrientChange: (next: SummaryNutrientKey) => void;
}>;

type Row = { key: string; name: string; value: string; amount: number; extra: string };

function Bars({
  title,
  columns,
  rows,
}: Readonly<{ title: string; columns: [string, string, string]; rows: Row[] }>) {
  const largest = Math.max(0, ...rows.map((row) => row.amount));
  return (
    <section className="rounded-md border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label={title}>
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="py-2 pr-3 font-medium">{columns[0]}</th>
              <th className="px-2 py-2 text-right font-medium">{columns[1]}</th>
              <th className="py-2 pl-2 text-right font-medium">{columns[2]}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row) => (
              <tr key={row.key}>
                <td className="w-full py-2 pr-3">
                  {row.name}
                  <span
                    aria-hidden="true"
                    className="mt-1 block h-1.5 rounded bg-teal-600"
                    style={{ width: `${String(largest > 0 ? (row.amount / largest) * 100 : 0)}%` }}
                  />
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{row.value}</td>
                <td className="whitespace-nowrap py-2 pl-2 text-right tabular-nums text-slate-600">
                  {row.extra}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const coverageOf = (bucket: NutritionBucket, nutrient: SummaryNutrientKey) =>
  shareText(spendingShare(bucket.nutrients[nutrient].known_eur, bucket.eur));

/** One nutrient by month, by category and by what brought most of it. */
export function NutrientBreakdown({ summary, range, nutrient, onNutrientChange }: Props) {
  const today = todayIso();
  const periodTotal = summary.totals.nutrients[nutrient].total;

  // A day's average, because the first and the current month are rarely whole.
  const months: Row[] = summary.months.map((month) => {
    const days = averagingDays(monthWithin(month.month, range), null, today);
    const { total } = month.nutrients[nutrient];
    const daily = total === null || days === null ? null : total / days;
    return {
      key: month.month,
      name: monthText(month.month),
      value: nutrientText(nutrient, daily),
      amount: daily ?? 0,
      extra: coverageOf(month, nutrient),
    };
  });

  const categories: Row[] = summary.categories
    .map((category) => ({
      key: category.category,
      name: category.category,
      value: nutrientText(nutrient, category.nutrients[nutrient].total),
      amount: category.nutrients[nutrient].total ?? 0,
      extra: coverageOf(category, nutrient),
    }))
    .sort((a, b) => b.amount - a.amount);

  const top = topCards(summary.cards, nutrient, TOP_LIMIT);

  return (
    <section aria-label="Звідки це" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Звідки це</h2>
        <label className={FIELD_LABEL_CLASS} htmlFor="nutrition-nutrient">
          <span>Показник</span>
          <select
            id="nutrition-nutrient"
            className={`mt-1 ${SELECT_CLASS}`}
            value={nutrient}
            onChange={(event) => onNutrientChange(event.target.value as SummaryNutrientKey)}
          >
            {SUMMARY_NUTRIENT_KEYS.map((key) => (
              <option key={key} value={key}>
                {NUTRIENT_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <Bars title="По місяцях" columns={['Місяць', 'За день', 'Є дані']} rows={months} />
      <Bars
        title="По категоріях"
        columns={['Категорія', 'За період', 'Є дані']}
        rows={categories}
      />

      <section className="rounded-md border border-slate-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-slate-900">Найбільше з цих товарів</h3>
        {top.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">Жодна картка не вказує цей показник.</p>
        ) : (
          <ol className="mt-1 divide-y divide-slate-100 text-sm" aria-label="Топ товарів">
            {top.map(({ card, total }) => (
              <li key={card.card_id} className="flex items-baseline justify-between gap-3 py-2">
                <span className="min-w-0">
                  <Link
                    to="/packaged-products/$id"
                    params={{ id: card.card_id }}
                    className="rounded font-medium text-teal-700 underline decoration-teal-200 underline-offset-4 hover:text-teal-900"
                  >
                    {card.name}
                  </Link>
                  <span className="block text-xs text-slate-500">
                    куплено {amountText(card.basis, card.amount)}
                  </span>
                </span>
                <span className="whitespace-nowrap text-right tabular-nums">
                  {nutrientText(nutrient, total)}
                  <span className="block text-xs text-slate-500">
                    {shareText(periodTotal ? total / periodTotal : null)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </section>
  );
}
