import {
  debtOf,
  isValidConsumedBy,
  parseConsumedBy,
  type HouseholdSide,
} from '@finance-tracker/domain';
import { formatMoney } from '@/shared/utils/format-money';

/** The same words the receipt form uses for `items.consumed_by`. */
export const SIDE_LABEL: Record<HouseholdSide, string> = { his: 'Він', hers: 'Вона' };

export function debtText(balance_eur: number): string {
  const debt = debtOf(balance_eur);
  if (!debt) return 'Ніхто нікому не винен';
  const amount = formatMoney(debt.amount_eur);
  return debt.from === 'hers' ? `Вона винна йому ${amount}` : `Він винен їй ${amount}`;
}

export function repaidText(net_eur: number): string {
  if (net_eur === 0) return formatMoney(0);
  return net_eur > 0
    ? `Вона повернула ${formatMoney(net_eur)}`
    : `Він повернув ${formatMoney(-net_eur)}`;
}

export function markText(consumedBy: string): string {
  if (!isValidConsumedBy(consumedBy)) return consumedBy;
  const mark = parseConsumedBy(consumedBy);
  if (mark.type === 'shared') return 'Спільне';
  if (mark.type === 'custom') {
    return `${SIDE_LABEL.his} ${String(mark.hisShare)}%, ${SIDE_LABEL.hers} ${String(mark.hersShare)}%`;
  }
  return SIDE_LABEL[mark.type];
}

const MONTH_FORMAT = new Intl.DateTimeFormat('uk-UA', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-05` as «травень 2026 р.». */
export function monthText(month: string): string {
  return MONTH_FORMAT.format(new Date(`${month}-01T00:00:00Z`));
}
