// What to buy where, right now (ADR-0039). A preference always beats a price; a
// closed store gives way to the next choice; every suggestion carries its reason.
// Pure: the caller passes the clock.

import { roundMoney } from './money';
import { berlinDate, storeOpenState, type StoreOpenState } from './shopping-hours';
import type {
  PriceBasis,
  ShoppingListItem,
  ShoppingListOverview,
  StorePreference,
} from './shopping-list';
import { comparableStorePrices, latestStorePrices, type StorePrice } from './shopping-price';

export type StoreReason =
  /** Chosen on the list item itself. */
  | { kind: 'item_store' }
  /** The item is tied to this store's own product. */
  | { kind: 'product_store' }
  /** Preference for the product family; rank 1 = first choice. */
  | { kind: 'preferred'; rank: number; note: string | null }
  | {
      kind: 'cheaper';
      saving: number;
      basis: PriceBasis;
      currency: string;
      than_store: string;
      price_date: string;
      is_stale: boolean;
    }
  /** Bought here before; nothing to compare the price with. */
  | { kind: 'last_bought'; date: string; is_stale: boolean };

export type StoreChoice = { store: string; reason: StoreReason };

export type PlannedItem = {
  item: ShoppingListItem;
  reason: StoreReason;
  /** The better store that is closed now, when this one stands in for it. */
  instead_of: string | null;
  /** The last known price in this store. */
  price: StorePrice | null;
};

export type StorePlan = { store: string; open: StoreOpenState; items: PlannedItem[] };

export type ShoppingPlan = {
  stores: StorePlan[];
  /** Open items nothing is known about: no preference, no purchase. */
  unassigned: ShoppingListItem[];
};

/** Stores for one item, best first, each with the reason it would be chosen for. */
export function rankStores(
  item: ShoppingListItem,
  preferences: readonly StorePreference[],
  today: string,
): StoreChoice[] {
  const choices: StoreChoice[] = [];
  const add = (store: string, reason: StoreReason) => {
    if (!choices.some((choice) => choice.store === store)) choices.push({ store, reason });
  };

  if (item.preferred_store) add(item.preferred_store, { kind: 'item_store' });
  if (item.link?.store) add(item.link.store, { kind: 'product_store' });

  const preference = preferences.find((entry) => entry.product_family_id === item.family_id);
  preference?.stores.forEach((store, index) => {
    add(store, { kind: 'preferred', rank: index + 1, note: preference.note });
  });

  const comparable = comparableStorePrices(item, today);
  comparable.forEach((price, index) => {
    const next = comparable[index + 1];
    const saving = next ? roundMoney(next.comparable.amount - price.comparable.amount) : 0;
    add(
      price.store,
      next && saving > 0
        ? {
            kind: 'cheaper',
            saving,
            basis: price.comparable.basis,
            currency: price.currency,
            than_store: next.store,
            price_date: price.date,
            is_stale: price.is_stale || next.is_stale,
          }
        : { kind: 'last_bought', date: price.date, is_stale: price.is_stale },
    );
  });
  for (const price of latestStorePrices(item, today)) {
    add(price.store, { kind: 'last_bought', date: price.date, is_stale: price.is_stale });
  }
  return choices;
}

export function planShopping(
  overview: Pick<
    ShoppingListOverview,
    'items' | 'preferences' | 'opening_hours' | 'hours_exceptions'
  >,
  now: Date,
): ShoppingPlan {
  const today = berlinDate(now);
  const openStates = new Map<string, StoreOpenState>();
  const openStateOf = (store: string): StoreOpenState => {
    const known = openStates.get(store);
    if (known) return known;
    const state = storeOpenState(store, overview.opening_hours, overview.hours_exceptions, now);
    openStates.set(store, state);
    return state;
  };

  const stores = new Map<string, StorePlan>();
  const unassigned: ShoppingListItem[] = [];
  for (const item of overview.items) {
    if (item.status !== 'needed' && item.status !== 'waiting') continue;
    const choices = rankStores(item, overview.preferences, today);
    const [best] = choices;
    if (!best) {
      unassigned.push(item);
      continue;
    }
    // Unknown hours are not closed: the store stays a candidate and says so. When
    // everything is closed (night, Sunday) the best store is still the answer.
    const chosen = choices.find((choice) => openStateOf(choice.store).state !== 'closed') ?? best;
    const plan = stores.get(chosen.store) ?? {
      store: chosen.store,
      open: openStateOf(chosen.store),
      items: [],
    };
    plan.items.push({
      item,
      reason: chosen.reason,
      instead_of: chosen === best ? null : best.store,
      price: latestStorePrices(item, today).find((price) => price.store === chosen.store) ?? null,
    });
    stores.set(chosen.store, plan);
  }

  const neededCount = (plan: StorePlan) =>
    plan.items.filter((entry) => entry.item.status === 'needed').length;
  for (const plan of stores.values()) {
    plan.items.sort(
      (a, b) => Number(a.item.status === 'waiting') - Number(b.item.status === 'waiting'),
    );
  }
  return {
    stores: [...stores.values()].sort(
      (a, b) =>
        Number(a.open.state === 'closed') - Number(b.open.state === 'closed') ||
        neededCount(b) - neededCount(a) ||
        b.items.length - a.items.length ||
        a.store.localeCompare(b.store),
    ),
    unassigned,
  };
}
