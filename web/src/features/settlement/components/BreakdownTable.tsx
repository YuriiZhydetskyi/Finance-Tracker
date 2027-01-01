import type { SettlementSummary } from '@finance-tracker/domain';
import { FIELD_LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/select-classes';
import { formatMoney } from '@/shared/utils/format-money';
import { monthText } from '@/shared/utils/format-month';
import { debtText, repaidText } from '../labels';

type Props = Readonly<{
  months: string[];
  month: string;
  onMonthChange: (month: string) => void;
  monthly: SettlementSummary;
  total: SettlementSummary;
  totalLabel: string;
}>;

type Row = { label: string; value: (summary: SettlementSummary) => string; strong?: boolean };

const ROWS: Row[] = [
  { label: 'Заплатив він', value: (s) => formatMoney(s.paid_eur.his) },
  { label: 'Заплатила вона', value: (s) => formatMoney(s.paid_eur.hers) },
  { label: 'Спільні покупки', value: (s) => formatMoney(s.shared_eur) },
  { label: 'Особисте його', value: (s) => formatMoney(s.own_eur.his) },
  { label: 'Особисте її', value: (s) => formatMoney(s.own_eur.hers) },
  { label: 'Поділене за частками', value: (s) => formatMoney(s.custom_eur) },
  { label: 'Припадає на нього', value: (s) => formatMoney(s.share_eur.his) },
  { label: 'Припадає на неї', value: (s) => formatMoney(s.share_eur.hers) },
  { label: 'Борг за покупки', value: (s) => debtText(s.purchases_debt_eur) },
  { label: 'Повернено готівкою', value: (s) => repaidText(s.repaid_eur) },
  { label: 'Залишок', value: (s) => debtText(s.balance_eur), strong: true },
];

export function BreakdownTable({
  months,
  month,
  onMonthChange,
  monthly,
  total,
  totalLabel,
}: Props) {
  // Shares other than halves are rare; the row appears only once there are some.
  const hasCustom = total.custom_eur !== 0 || monthly.custom_eur !== 0;
  const rows = ROWS.filter((row) => hasCustom || row.label !== 'Поділене за частками');

  return (
    <section className="rounded-md border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">Розбивка</h2>
      <label className="mt-2 block max-w-xs">
        <span className={FIELD_LABEL_CLASS}>Місяць</span>
        <select
          className={SELECT_CLASS}
          value={month}
          onChange={(event) => onMonthChange(event.target.value)}
        >
          {months.map((value) => (
            <option key={value} value={value}>
              {monthText(value)}
            </option>
          ))}
        </select>
      </label>
      <table className="mt-3 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-1 font-medium">
              <span className="sr-only">Показник</span>
            </th>
            <th className="py-1 pl-2 text-right font-medium">{monthText(month)}</th>
            <th className="py-1 pl-2 text-right font-medium">{totalLabel}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.label} className={row.strong ? 'font-semibold' : ''}>
              <th scope="row" className="py-1.5 text-left font-normal text-slate-600">
                {row.label}
              </th>
              <td className="py-1.5 pl-2 text-right tabular-nums">{row.value(monthly)}</td>
              <td className="py-1.5 pl-2 text-right tabular-nums">{row.value(total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
