import type { ReactNode } from 'react';
import type { ShoppingListItem } from '@finance-tracker/domain';
import { Button } from '@/shared/ui/Button';
import type { ShoppingAction } from '../types';
import { formatDay, formatQuantity } from '../utils/labels';
import { CheckButton } from './CheckButton';

export type ItemActions = {
  onAct: (item: ShoppingListItem, action: ShoppingAction, receiptId?: string) => void;
  onOpen: (item: ShoppingListItem) => void;
};

type Props = Readonly<{
  item: ShoppingListItem;
  today: string;
  actions: ItemActions;
  /** The line under the title: a price in the list, a reason in the store view. */
  children?: ReactNode;
}>;

export function ItemRow({ item, today, actions, children }: Props) {
  const quantity = formatQuantity(item);
  const suggested = item.suggested_purchase;
  return (
    <li className="rounded-md border border-slate-200 bg-white">
      <div className="flex items-stretch">
        <CheckButton title={item.title} onClick={() => actions.onAct(item, 'buy')} />
        <button
          type="button"
          onClick={() => actions.onOpen(item)}
          className="min-h-12 min-w-0 flex-1 rounded-md py-2.5 pr-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
        >
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 break-words text-base font-medium leading-snug text-slate-900">
              {item.title}
            </span>
            {quantity && (
              <span className="shrink-0 text-sm tabular-nums text-slate-600">{quantity}</span>
            )}
          </span>
          {item.note && (
            <span className="block break-words text-sm text-slate-600">{item.note}</span>
          )}
          {children}
        </button>
      </div>
      {suggested && (
        <div className="flex flex-wrap items-center gap-2 border-t border-amber-200 bg-amber-50 px-3 py-2">
          <p className="min-w-0 flex-1 basis-52 break-words text-sm text-amber-900">
            Схоже, вже куплено: {suggested.product_name}, {suggested.store},{' '}
            {formatDay(suggested.date, today)}
          </p>
          <div className="flex gap-1">
            <Button
              variant="secondary"
              className="h-11"
              aria-label={`Так, куплено: ${item.title}`}
              onClick={() => actions.onAct(item, 'buy', suggested.receipt_id)}
            >
              Так
            </Button>
            <Button
              variant="ghost"
              className="h-11"
              aria-label={`Ні, ще треба: ${item.title}`}
              onClick={() => actions.onAct(item, 'dismiss', suggested.receipt_id)}
            >
              Ні
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
