import { Link } from '@tanstack/react-router';
import { berlinDate, type ShoppingListItem } from '@finance-tracker/domain';
import { Button } from '@/shared/ui/Button';
import { formatDay, personName } from '../utils/labels';
import type { ItemActions } from './ItemRow';

type Props = Readonly<{ items: ShoppingListItem[]; today: string; actions: ItemActions }>;

function BoughtBy({ item, today }: Readonly<{ item: ShoppingListItem; today: string }>) {
  const receipt = item.bought_receipt;
  if (receipt) {
    return (
      <Link
        to="/edit/$id"
        params={{ id: receipt.id }}
        className="inline-flex min-h-8 items-center text-xs text-slate-600 underline underline-offset-2"
      >
        {item.bought_source === 'receipt' ? 'за чеком' : 'чек'} {receipt.store},{' '}
        {formatDay(receipt.date, today)}
      </Link>
    );
  }
  const day = item.bought_at === null ? null : berlinDate(new Date(item.bought_at));
  return (
    <p className="text-xs text-slate-500">
      {item.bought_source === 'receipt' ? 'за чеком, який потім видалили' : 'позначено вручну'}
      {item.bought_by && `, ${personName(item.bought_by)}`}
      {day && `, ${formatDay(day, today)}`}
    </p>
  );
}

/** Bought in the last two weeks, each with a one-tap way back. */
export function BoughtList({ items, today, actions }: Props) {
  const bought = items
    .filter((item) => item.status === 'bought')
    .sort((a, b) => Date.parse(b.bought_at ?? '') - Date.parse(a.bought_at ?? ''));
  if (bought.length === 0) return null;
  return (
    <section aria-label="Нещодавно куплено" className="space-y-2">
      <h2 className="text-sm font-semibold text-slate-700">Нещодавно куплено</h2>
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50">
        {bought.map((item) => (
          <li key={item.id} className="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-slate-500 line-through">{item.title}</p>
              <BoughtBy item={item} today={today} />
            </div>
            <Button
              variant="ghost"
              className="h-11 shrink-0"
              aria-label={`Повернути у список: ${item.title}`}
              onClick={() => actions.onAct(item, 'restore')}
            >
              Повернути
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
