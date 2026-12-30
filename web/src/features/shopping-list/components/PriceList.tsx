import {
  latestStorePrices,
  meetsTargetPrice,
  type ShoppingListItem,
} from '@finance-tracker/domain';
import { StoreLogo } from '@/shared/ui/StoreLogo';
import { cn } from '@/shared/ui/cn';
import { formatMoney } from '@/shared/utils/format-money';
import { describeComparable, formatDay, formatShelfPrice } from '../utils/labels';

type Props = Readonly<{ item: ShoppingListItem; today: string }>;

/** The last price in every store, always with its date. */
export function PriceList({ item, today }: Props) {
  if (item.link === null) {
    return (
      <p className="text-sm text-slate-600">
        Цін немає: позиція не прив’язана до товару. Знайди товар вище, і тут з’являться ціни з
        чеків.
      </p>
    );
  }
  const prices = latestStorePrices(item, today);
  if (prices.length === 0) {
    return <p className="text-sm text-slate-600">Цін немає: цього ще не купували.</p>;
  }
  return (
    <ul className="divide-y divide-slate-100">
      {prices.map((price) => {
        const comparable = describeComparable(price);
        return (
          <li
            key={price.store}
            className={cn('flex items-start gap-2 py-2', price.is_stale && 'text-slate-500')}
          >
            <StoreLogo store={price.store} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{price.store}</p>
              <p className="truncate text-xs text-slate-500">{price.product_name}</p>
              {price.discounted_price !== null && (
                <p className="text-xs text-slate-500">
                  тоді зі знижкою {formatMoney(price.discounted_price, price.currency)}
                </p>
              )}
            </div>
            <div className="text-right">
              <p className="text-sm font-semibold tabular-nums">{formatShelfPrice(price)}</p>
              {comparable && <p className="text-xs text-slate-500">{comparable}</p>}
              <p className={cn('text-xs', price.is_stale ? 'text-amber-700' : 'text-slate-500')}>
                {formatDay(price.date, today)}
                {price.is_stale && ', стара ціна'}
              </p>
              {meetsTargetPrice(item, price) === true && (
                <p className="text-xs font-medium text-emerald-700">не вище за бажану</p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
