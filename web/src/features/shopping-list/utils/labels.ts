import {
  addDaysIso,
  isoToUtcDate,
  isoWeekday,
  type PriceBasis,
  type ShoppingLink,
  type ShoppingListItem,
  type StoreOpenState,
  type StorePrice,
  type StoreReason,
} from '@finance-tracker/domain';
import { formatMoney } from '@/shared/utils/format-money';
import type { ShoppingChange } from '../types';

export const UNIT_LABEL = { pcs: 'шт', g: 'г', kg: 'кг', ml: 'мл', l: 'л' } as const;

export const BASIS_LABEL: Record<PriceBasis, string> = {
  package: 'за упаковку',
  kg: 'за кг',
  l: 'за л',
  pcs: 'за шт',
};

export const LINK_KIND_LABEL: Record<ShoppingLink['kind'], string> = {
  family: 'тип товару',
  card: 'картка товару',
  product: 'товар магазину',
};

export const WEEKDAY_LABEL = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд'] as const;

const DAY_THIS_YEAR = new Intl.DateTimeFormat('uk-UA', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const DAY_OTHER_YEAR = new Intl.DateTimeFormat('uk-UA', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const QUANTITY = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 3 });

/** "5 черв.", with the year when it is not this one. */
export function formatDay(iso: string, today: string): string {
  const date = isoToUtcDate(iso);
  if (!date) return iso;
  const isThisYear = iso.slice(0, 4) === today.slice(0, 4);
  return (isThisYear ? DAY_THIS_YEAR : DAY_OTHER_YEAR).format(date);
}

export function formatQuantity(item: Pick<ShoppingListItem, 'quantity' | 'unit'>): string | null {
  if (item.quantity === null) return null;
  const amount = QUANTITY.format(item.quantity);
  return item.unit === null ? `× ${amount}` : `${amount} ${UNIT_LABEL[item.unit]}`;
}

export function formatPer(amount: number, basis: PriceBasis, currency: string): string {
  const money = formatMoney(amount, currency);
  return basis === 'package' ? `${money} за упаковку` : `${money}/${UNIT_LABEL[basis]}`;
}

/** The shelf price as it is printed: per kilogram for weighed goods, per package otherwise. */
export function formatShelfPrice(price: StorePrice): string {
  return price.comparable.size_source === 'weighed'
    ? formatPer(price.shelf_price, price.comparable.basis, price.currency)
    : formatMoney(price.shelf_price, price.currency);
}

/** The second line under a shelf price: what it is per kilogram, litre or piece. */
export function describeComparable(price: StorePrice): string | null {
  const { amount, basis, size_source } = price.comparable;
  if (size_source === 'weighed') return null;
  if (size_source === null) return 'за упаковку, розмір невідомий';
  const perUnit = formatPer(amount, basis, price.currency);
  return size_source === 'name' ? `${perUnit}, розмір з назви` : perUnit;
}

export function describeReason(reason: StoreReason, today: string): string {
  switch (reason.kind) {
    case 'item_store':
      return 'обрано для цієї позиції';
    case 'product_store':
      return 'товар цього магазину';
    case 'preferred': {
      const rank = reason.rank === 1 ? 'улюблений магазин' : `${String(reason.rank)}-й вибір`;
      return reason.note ? `${rank}: ${reason.note}` : rank;
    }
    case 'cheaper': {
      const saving = formatPer(reason.saving, reason.basis, reason.currency);
      const day = formatDay(reason.price_date, today);
      return `${day} тут було дешевше на ${saving}, ніж у ${reason.than_store}${reason.is_stale ? ', ціни старі' : ''}`;
    }
    case 'last_bought':
      return `тут купували ${formatDay(reason.date, today)}${reason.is_stale ? ', давно' : ''}`;
  }
}

function formatClosing(time: string): string {
  return time === '24:00' ? 'опівночі' : time;
}

export function describeOpenState(open: StoreOpenState, today: string): string {
  switch (open.state) {
    case 'unknown':
      return 'години роботи не вказані';
    case 'open': {
      const until = `відчинено до ${formatClosing(open.closes_at)}`;
      return open.minutes_left <= 60 ? `${until}, ще ${String(open.minutes_left)} хв` : until;
    }
    case 'closed': {
      const note = open.note ? ` (${open.note})` : '';
      if (!open.opens_next) return `зачинено${note}`;
      const { date, time } = open.opens_next;
      const day =
        date === today
          ? ''
          : date === addDaysIso(today, 1)
            ? 'завтра '
            : `${WEEKDAY_LABEL[isoWeekday(date) - 1] ?? ''}, ${formatDay(date, today)} `;
      return `зачинено${note}, відчиниться ${day}о ${time}`;
    }
  }
}

/** What a change was about, to name it in an error. */
export function describeChange(change: ShoppingChange): string {
  switch (change.type) {
    case 'add':
    case 'edit':
    case 'act':
      return `«${change.item.title}»`;
    case 'save_preference':
    case 'delete_preference':
      return `Вподобання «${change.preference.family_name ?? ''}»`;
    case 'save_hours':
      return `Години роботи ${change.store}`;
    case 'add_hours_exception':
    case 'delete_hours_exception':
      return 'Винятки в годинах роботи';
  }
}

/** Who added an item, short enough for a phone. */
export function personName(email: string): string {
  return email.split('@')[0] ?? email;
}
