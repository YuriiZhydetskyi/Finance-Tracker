import { describe, expect, it } from 'vitest';
import type {
  ShoppingListItem,
  ShoppingPrice,
  StoreOpeningHours,
  StorePreference,
} from './shopping-list';
import { planShopping, rankStores } from './shopping-plan';

// Wednesday 2026-06-10, 21:30 in Berlin.
const LATE_EVENING = new Date('2026-06-10T19:30:00Z');
const NOON = new Date('2026-06-10T10:00:00Z');

let sequence = 0;

function price(store: string, unit_price: number, fields: Partial<ShoppingPrice> = {}) {
  return {
    store,
    product_id: 'p',
    product_name: 'X 1kg',
    receipt_id: 'r',
    date: '2026-06-01',
    unit_price,
    paid_unit_price: unit_price,
    currency: 'EUR',
    sold_by_weight: false,
    package_size: null,
    package_unit: null,
    ...fields,
  } satisfies ShoppingPrice;
}

function item(fields: Partial<ShoppingListItem>): ShoppingListItem {
  sequence += 1;
  return {
    id: `i${sequence}`,
    title: `Item ${sequence}`,
    note: null,
    quantity: null,
    unit: null,
    status: 'needed',
    previous_status: null,
    target_price: null,
    target_price_basis: 'package',
    preferred_store: null,
    product_family_id: 'milk',
    packaged_product_id: null,
    product_id: null,
    link: { kind: 'family', name: 'Молоко', store: null },
    family_id: 'milk',
    family_name: 'Молоко',
    added_by: 'a@example.com',
    created_at: '2026-06-01T10:00:00Z',
    updated_at: '2026-06-01T10:00:00Z',
    bought_at: null,
    bought_source: null,
    bought_by: null,
    bought_receipt: null,
    suggested_purchase: null,
    prices: [],
    ...fields,
  };
}

const preference = (stores: string[], note: string | null = null): StorePreference => ({
  product_family_id: 'milk',
  family_name: 'Молоко',
  stores,
  note,
  updated_at: '2026-06-01T10:00:00Z',
});

const hours = (store: string, closes_at: string | null): StoreOpeningHours[] =>
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    store,
    weekday,
    closed: closes_at === null,
    opens_at: closes_at === null ? null : '07:00',
    closes_at,
  }));

function plan(
  items: ShoppingListItem[],
  options: {
    preferences?: StorePreference[];
    opening_hours?: StoreOpeningHours[];
    now?: Date;
  } = {},
) {
  return planShopping(
    {
      items,
      preferences: options.preferences ?? [],
      opening_hours: options.opening_hours ?? [],
      hours_exceptions: [],
    },
    options.now ?? NOON,
  );
}

describe('rankStores', () => {
  const order = (row: ShoppingListItem, preferences: StorePreference[] = []) =>
    rankStores(row, preferences, '2026-06-10').map(
      ({ store, reason }) => `${store}:${reason.kind}`,
    );

  it('puts a preference before any price, and the item before the family', () => {
    const row = item({ preferred_store: 'D', prices: [price('A', 1), price('B', 5)] });
    expect(order(row, [preference(['B', 'C'])])).toEqual([
      'D:item_store',
      'B:preferred',
      'C:preferred',
      'A:cheaper',
    ]);
  });

  it("goes to the product's own store when the item names a store product", () => {
    const row = item({
      link: { kind: 'product', name: 'X', store: 'C' },
      prices: [price('C', 3)],
    });
    expect(order(row)).toEqual(['C:product_store']);
  });

  it('explains how much cheaper, than where and as of when', () => {
    const [best] = rankStores(
      item({ prices: [price('A', 3.5), price('B', 2.9)] }),
      [],
      '2026-06-10',
    );
    expect(best).toEqual({
      store: 'B',
      reason: {
        kind: 'cheaper',
        saving: 0.6,
        basis: 'kg',
        currency: 'EUR',
        than_store: 'A',
        price_date: '2026-06-01',
        is_stale: false,
      },
    });
  });

  it('does not call an equal or a single price cheaper', () => {
    expect(order(item({ prices: [price('A', 2), price('B', 2)] }))).toEqual([
      'A:last_bought',
      'B:last_bought',
    ]);
    expect(order(item({ prices: [price('A', 2)] }))).toEqual(['A:last_bought']);
  });

  it('knows nothing about an item without a link', () => {
    expect(order(item({ link: null, family_id: null, product_family_id: null }))).toEqual([]);
  });
});

describe('planShopping', () => {
  it('moves to the next choice when the preferred store is already closed', () => {
    const result = plan([item({})], {
      preferences: [preference(['A', 'B'], 'смак')],
      opening_hours: [...hours('A', '20:00'), ...hours('B', '22:00')],
      now: LATE_EVENING,
    });
    expect(result.stores).toHaveLength(1);
    expect(result.stores[0]).toMatchObject({
      store: 'B',
      open: { state: 'open', minutes_left: 30 },
    });
    expect(result.stores[0]!.items[0]).toMatchObject({
      reason: { kind: 'preferred', rank: 2, note: 'смак' },
      instead_of: 'A',
    });
  });

  it('keeps the first choice when every candidate is closed', () => {
    const result = plan([item({})], {
      preferences: [preference(['A', 'B'])],
      opening_hours: [...hours('A', null), ...hours('B', null)],
    });
    expect(result.stores[0]).toMatchObject({ store: 'A', open: { state: 'closed' } });
    expect(result.stores[0]!.items[0]!.instead_of).toBeNull();
  });

  it('treats unknown hours as a candidate, not as closed', () => {
    const result = plan([item({})], { preferences: [preference(['A', 'B'])], now: LATE_EVENING });
    expect(result.stores[0]).toMatchObject({ store: 'A', open: { state: 'unknown' } });
  });

  it('orders open stores first, then by how much is needed there', () => {
    const at = (store: string, fields: Partial<ShoppingListItem> = {}) =>
      item({ preferred_store: store, link: null, family_id: null, ...fields });
    const result = plan(
      [
        at('Closed'),
        at('Closed'),
        at('Closed'),
        at('Waiting', { status: 'waiting' }),
        at('Waiting', { status: 'waiting' }),
        at('Needed', { status: 'waiting', title: 'later' }),
        at('Needed', { title: 'now' }),
      ],
      { opening_hours: hours('Closed', null) },
    );
    expect(result.stores.map((entry) => entry.store)).toEqual(['Needed', 'Waiting', 'Closed']);
    expect(result.stores[0]!.items.map((entry) => entry.item.title)).toEqual(['now', 'later']);
  });

  it('lists what nothing is known about and leaves out what is done', () => {
    const free = item({ link: null, family_id: null });
    const result = plan([
      free,
      item({ status: 'bought', preferred_store: 'A' }),
      item({ status: 'removed', preferred_store: 'A' }),
    ]);
    expect(result).toEqual({ stores: [], unassigned: [free] });
  });

  it('shows the last price of the chosen store', () => {
    const result = plan([item({ preferred_store: 'A', prices: [price('A', 2), price('B', 1)] })]);
    expect(result.stores[0]!.items[0]!.price).toMatchObject({ store: 'A', shelf_price: 2 });
  });
});
