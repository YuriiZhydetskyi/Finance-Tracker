import {
  latestStorePrices,
  meetsTargetPrice,
  type PlannedItem,
  type ShoppingListItem,
  type ShoppingPlan,
} from '@finance-tracker/domain';
import { BASIS_LABEL, describeComparable, formatDay, formatShelfPrice } from '../utils/labels';
import { formatMoney } from '@/shared/utils/format-money';
import { ItemRow, type ItemActions } from './ItemRow';

type Props = Readonly<{
  items: ShoppingListItem[];
  plan: ShoppingPlan;
  today: string;
  actions: ItemActions;
}>;

function PriceLine({
  item,
  planned,
  today,
}: Readonly<{ item: ShoppingListItem; planned: PlannedItem | undefined; today: string }>) {
  const price = planned?.price ?? latestStorePrices(item, today)[0];
  if (!price) {
    return item.link ? <span className="block text-xs text-slate-500">цін ще немає</span> : null;
  }
  const comparable = describeComparable(price);
  return (
    <span className="block text-xs text-slate-500">
      {price.store}: {formatShelfPrice(price)}
      {comparable && ` (${comparable})`}, {formatDay(price.date, today)}
      {price.is_stale && ', стара ціна'}
    </span>
  );
}

function TargetLine({ item, today }: Readonly<{ item: ShoppingListItem; today: string }>) {
  if (item.target_price === null) return null;
  const met = latestStorePrices(item, today).find((price) => meetsTargetPrice(item, price));
  return (
    <span className="block text-xs text-slate-600">
      бажана ціна {formatMoney(item.target_price)} {BASIS_LABEL[item.target_price_basis]}
      {met && (
        <span className="font-medium text-emerald-700">
          , {formatDay(met.date, today)} така була у {met.store}
        </span>
      )}
    </span>
  );
}

function Group({
  title,
  emptyText,
  items,
  plannedById,
  today,
  actions,
}: Readonly<{
  title: string;
  emptyText: string | null;
  items: ShoppingListItem[];
  plannedById: Map<string, PlannedItem>;
  today: string;
  actions: ItemActions;
}>) {
  if (items.length === 0 && emptyText === null) return null;
  return (
    <section aria-label={title} className="space-y-2">
      <h2 className="text-sm font-semibold text-slate-700">
        {title} <span className="font-normal text-slate-500">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-600">
          {emptyText}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <ItemRow key={item.id} item={item} today={today} actions={actions}>
              <PriceLine item={item} planned={plannedById.get(item.id)} today={today} />
              <TargetLine item={item} today={today} />
            </ItemRow>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ListView({ items, plan, today, actions }: Props) {
  const plannedById = new Map(
    plan.stores.flatMap((store) => store.items.map((entry) => [entry.item.id, entry] as const)),
  );
  return (
    <div className="space-y-5">
      <Group
        title="Потрібно зараз"
        emptyText="Нічого терміново не потрібно."
        items={items.filter((item) => item.status === 'needed')}
        plannedById={plannedById}
        today={today}
        actions={actions}
      />
      <Group
        title="Чекає на знижку"
        emptyText={null}
        items={items.filter((item) => item.status === 'waiting')}
        plannedById={plannedById}
        today={today}
        actions={actions}
      />
    </div>
  );
}
