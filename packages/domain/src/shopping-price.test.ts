import { describe, expect, it } from 'vitest';
import type { ShoppingListItem, ShoppingPrice } from './shopping-list';
import {
  comparablePrice,
  comparableStorePrices,
  latestStorePrices,
  meetsTargetPrice,
  packageSizeFromName,
} from './shopping-price';

const TODAY = '2026-06-10';

function price(fields: Partial<ShoppingPrice>): ShoppingPrice {
  const unit_price = fields.unit_price ?? 1;
  return {
    store: 'A',
    product_id: 'p',
    product_name: 'Etwas',
    receipt_id: 'r',
    date: '2026-06-01',
    unit_price,
    paid_unit_price: unit_price,
    currency: 'EUR',
    sold_by_weight: false,
    package_size: null,
    package_unit: null,
    ...fields,
  };
}

function item(fields: Partial<ShoppingListItem>): ShoppingListItem {
  return {
    id: 'i',
    title: 'Етвас',
    note: null,
    quantity: null,
    unit: null,
    status: 'needed',
    previous_status: null,
    target_price: null,
    target_price_basis: 'package',
    preferred_store: null,
    product_family_id: 'family',
    packaged_product_id: null,
    product_id: null,
    link: { kind: 'family', name: 'Родина', store: null },
    family_id: 'family',
    family_name: 'Родина',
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

describe('packageSizeFromName', () => {
  it.each([
    ['Joghurt 500g', 0.5, 'kg'],
    ['Vollmilch 3,5% 1L', 1, 'l'],
    ['Cola 6x1,5l', 9, 'l'],
    ['Riegel 5 x 40 g', 0.2, 'kg'],
    ['Mehl 1.000 g', 1, 'kg'],
    ['Wasser 1.5 l', 1.5, 'l'],
    ['Bier 50 cl', 0.5, 'l'],
    ['Eier 10 St', 10, 'pcs'],
    ['Brötchen 6er', 6, 'pcs'],
  ] as const)('%s', (name, amount, basis) => {
    const size = packageSizeFromName(name);
    expect(size?.basis).toBe(basis);
    expect(size?.amount).toBeCloseTo(amount, 6);
  });

  it.each([
    ['Bananen'],
    ['Milch 3,5%'],
    ['Cola 6er 1,5l'],
    ['Set 200g + 50g'],
    ['Artikel 12345'],
    ['Vitamin B12 Gel'],
    ['Wasser 0 l'],
  ])('%s is unknown', (name) => {
    expect(packageSizeFromName(name)).toBeNull();
  });
});

describe('comparablePrice', () => {
  it('takes the printed price of a weighed product as the price per kilogram', () => {
    expect(comparablePrice(price({ unit_price: 1.79, sold_by_weight: true }))).toEqual({
      amount: 1.79,
      basis: 'kg',
      size_source: 'weighed',
    });
  });

  it('divides by the catalogue size, which beats the size in the name', () => {
    const catalogue = { package_size: 500, package_unit: 'g' } as const;
    expect(
      comparablePrice(price({ unit_price: 2, product_name: 'Kaffee 1kg', ...catalogue })),
    ).toEqual({ amount: 4, basis: 'kg', size_source: 'catalogue' });
    expect(comparablePrice(price({ unit_price: 2, product_name: 'Kaffee 250g' }))).toEqual({
      amount: 8,
      basis: 'kg',
      size_source: 'name',
    });
  });

  it('stays a package price when the size is unknown', () => {
    expect(comparablePrice(price({ unit_price: 2.499 }))).toEqual({
      amount: 2.5,
      basis: 'package',
      size_source: null,
    });
  });
});

describe('latestStorePrices', () => {
  it('keeps the newest per store and marks prices older than 60 days', () => {
    const rows = latestStorePrices(
      item({
        prices: [
          price({ store: 'A', date: '2026-06-01', unit_price: 3 }),
          price({ store: 'A', date: '2026-01-01', unit_price: 1 }),
          price({ store: 'B', date: '2026-04-11', unit_price: 2 }),
          price({ store: 'C', date: '2026-04-10', unit_price: 2 }),
        ],
      }),
      TODAY,
    );
    expect(rows.map((row) => [row.store, row.shelf_price, row.is_stale])).toEqual([
      ['A', 3, false],
      ['B', 2, false],
      ['C', 2, true],
    ]);
  });

  it('shows a discount apart from the shelf price and never a refund or a free line', () => {
    const rows = latestStorePrices(
      item({
        prices: [
          price({ store: 'A', unit_price: 5.49, paid_unit_price: 4.49 }),
          price({ store: 'B', unit_price: -2 }),
          price({ store: 'C', unit_price: 5, paid_unit_price: 0 }),
        ],
      }),
      TODAY,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ shelf_price: 5.49, discounted_price: 4.49 });
  });
});

describe('comparableStorePrices', () => {
  const stores = (row: ShoppingListItem) =>
    comparableStorePrices(row, TODAY).map((entry) => `${entry.store}:${entry.comparable.amount}`);

  it('compares per kilogram across package sizes', () => {
    expect(
      stores(
        item({
          prices: [
            price({ store: 'A', unit_price: 2, product_name: 'X 250g' }),
            price({ store: 'B', unit_price: 3, product_name: 'X 500g' }),
          ],
        }),
      ),
    ).toEqual(['B:6', 'A:8']);
  });

  it('never compares package prices of different products of a family', () => {
    const prices = [
      price({ store: 'A', unit_price: 1 }),
      price({ store: 'B', unit_price: 9, product_name: 'Großpackung' }),
    ];
    expect(stores(item({ prices }))).toEqual([]);
    const sameProduct = { kind: 'card', name: 'X', store: null } as const;
    expect(stores(item({ prices, link: sameProduct }))).toEqual(['A:1', 'B:9']);
  });

  it('does not mix currencies or let an old low price beat a recent one', () => {
    expect(
      stores(
        item({
          prices: [
            price({ store: 'A', unit_price: 5, product_name: 'X 1kg' }),
            price({ store: 'B', unit_price: 6, product_name: 'X 1kg' }),
            price({ store: 'C', unit_price: 1, product_name: 'X 1kg', date: '2026-01-01' }),
            price({ store: 'D', unit_price: 2, product_name: 'X 1kg', currency: 'UAH' }),
          ],
        }),
      ),
    ).toEqual(['A:5', 'B:6']);
  });

  it('falls back to old prices when there is nothing newer', () => {
    expect(
      stores(
        item({
          prices: [
            price({ store: 'A', unit_price: 5, product_name: 'X 1kg', date: '2026-01-02' }),
            price({ store: 'B', unit_price: 4, product_name: 'X 1kg', date: '2026-01-01' }),
          ],
        }),
      ),
    ).toEqual(['B:4', 'A:5']);
  });
});

describe('meetsTargetPrice', () => {
  const check = (fields: Partial<ShoppingListItem>, row: Partial<ShoppingPrice>) => {
    const target = item({ target_price: 4, ...fields, prices: [price(row)] });
    return meetsTargetPrice(target, latestStorePrices(target, TODAY)[0]!);
  };

  it('compares in the basis the target was given in', () => {
    expect(check({}, { unit_price: 4 })).toBe(true);
    expect(check({}, { unit_price: 4.01 })).toBe(false);
    expect(check({ target_price_basis: 'kg' }, { unit_price: 1.9, product_name: 'X 500g' })).toBe(
      true,
    );
    expect(check({ target_price_basis: 'kg' }, { unit_price: 2.5, product_name: 'X 500g' })).toBe(
      false,
    );
  });

  it('cannot tell without a target, a size, a recent price or euros', () => {
    expect(check({ target_price: null }, {})).toBeNull();
    expect(check({ target_price_basis: 'kg' }, { unit_price: 1 })).toBeNull();
    expect(check({}, { date: '2026-01-01' })).toBeNull();
    expect(check({}, { currency: 'UAH' })).toBeNull();
  });
});
