import { spendingShare, type NutritionSummary } from '@finance-tracker/domain';
import { formatMoney } from '@/shared/utils/format-money';
import { shareText } from '../labels';

type Props = Readonly<{ totals: NutritionSummary['totals'] }>;

const PARTS = [
  { key: 'counted_eur', label: 'Пораховано', color: 'bg-teal-600' },
  { key: 'no_card_eur', label: 'Немає картки', color: 'bg-slate-400' },
  { key: 'no_nutrition_eur', label: 'На картці немає харчової цінності', color: 'bg-amber-500' },
  {
    key: 'no_amount_eur',
    label: 'Невідома кількість: штуки, немає ваги або інша одиниця',
    color: 'bg-amber-200',
  },
] as const;

/** How much of the spending the figures stand on, and why the rest is missing. */
export function CoveragePanel({ totals }: Props) {
  return (
    <section
      aria-label="Повнота даних"
      className="rounded-md border border-amber-200 bg-amber-50 p-4"
    >
      <h2 className="text-sm font-semibold text-slate-900">
        Пораховано {shareText(spendingShare(totals.counted_eur, totals.eur))} витрат на продукти
      </h2>
      <p className="text-xs text-slate-600">
        {formatMoney(totals.counted_eur)} з {formatMoney(totals.eur)}. Цифри нижче це нижня межа:
        решту куплено, але її склад невідомий.
      </p>
      <div aria-hidden="true" className="mt-3 flex h-3 overflow-hidden rounded bg-white">
        {PARTS.map((part) => (
          <span
            key={part.key}
            className={part.color}
            style={{
              width: `${String((spendingShare(totals[part.key], totals.eur) ?? 0) * 100)}%`,
            }}
          />
        ))}
      </div>
      <ul className="mt-2 space-y-1 text-sm">
        {PARTS.map((part) => (
          <li key={part.key} className="flex items-baseline justify-between gap-3">
            <span className="flex items-baseline gap-2">
              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${part.color}`} />
              {part.label}
            </span>
            <span className="whitespace-nowrap tabular-nums">{formatMoney(totals[part.key])}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
