import type { ShoppingPlan, StorePlan } from '@finance-tracker/domain';
import { StoreLogo } from '@/shared/ui/StoreLogo';
import { cn } from '@/shared/ui/cn';
import {
  describeComparable,
  describeOpenState,
  describeReason,
  formatDay,
  formatShelfPrice,
} from '../utils/labels';
import { ItemRow, type ItemActions } from './ItemRow';

type Props = Readonly<{ plan: ShoppingPlan; today: string; actions: ItemActions }>;

const OPEN_STATE_CLASS = {
  open: 'text-emerald-700',
  closed: 'text-red-700',
  unknown: 'text-slate-500',
} as const;

function StoreSection({
  plan,
  today,
  actions,
}: Readonly<{ plan: StorePlan; today: string; actions: ItemActions }>) {
  const isClosingSoon = plan.open.state === 'open' && plan.open.minutes_left <= 60;
  return (
    <section aria-label={plan.store} className="space-y-2">
      <div className="flex items-center gap-2">
        <StoreLogo store={plan.store} className="size-7" />
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-slate-900">
            {plan.store}{' '}
            <span className="text-sm font-normal text-slate-500">{plan.items.length}</span>
          </h2>
          <p
            className={cn(
              'text-xs',
              isClosingSoon ? 'font-medium text-amber-700' : OPEN_STATE_CLASS[plan.open.state],
            )}
          >
            {describeOpenState(plan.open, today)}
          </p>
        </div>
      </div>
      <ul className="space-y-2">
        {plan.items.map(({ item, reason, instead_of, price }) => {
          const comparable = price && describeComparable(price);
          return (
            <ItemRow key={item.id} item={item} today={today} actions={actions}>
              <span className="block text-xs text-slate-600">
                {describeReason(reason, today)}
                {instead_of && ` (у ${instead_of} зараз зачинено)`}
              </span>
              {price && (
                <span className="block text-xs text-slate-500">
                  {formatShelfPrice(price)}
                  {comparable && ` (${comparable})`}, {formatDay(price.date, today)}
                  {price.is_stale && ', стара ціна'}
                </span>
              )}
              {item.status === 'waiting' && (
                <span className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
                  лише зі знижкою
                </span>
              )}
            </ItemRow>
          );
        })}
      </ul>
    </section>
  );
}

export function StoreView({ plan, today, actions }: Props) {
  if (plan.stores.length === 0 && plan.unassigned.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
        Список порожній.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {plan.stores.map((store) => (
        <StoreSection key={store.store} plan={store} today={today} actions={actions} />
      ))}
      {plan.unassigned.length > 0 && (
        <section aria-label="Магазин невідомий" className="space-y-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Магазин невідомий</h2>
            <p className="text-xs text-slate-500">
              Немає ні вподобань, ні минулих покупок. Прив’яжи позицію до товару або вкажи магазин.
            </p>
          </div>
          <ul className="space-y-2">
            {plan.unassigned.map((item) => (
              <ItemRow key={item.id} item={item} today={today} actions={actions} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
