import { describe, expect, it } from 'vitest';
import {
  ShoppingItemFieldsSchema,
  ShoppingListOverviewSchema,
  makeShoppingItem,
} from './shopping-list';
import { ULID_REGEX } from './ulid';

const ADDED = { added_by: 'a@example.com', created_at: '2026-06-10T10:00:00.000Z' };

describe('makeShoppingItem', () => {
  it('is free text by default', () => {
    const item = makeShoppingItem({ title: '  Молоко ', ...ADDED });
    expect(item.id).toMatch(ULID_REGEX);
    expect(item).toMatchObject({ title: 'Молоко', status: 'needed', link: null, family_id: null });
  });

  it('ties the item to exactly one thing', () => {
    const family = makeShoppingItem({
      title: 'Молоко',
      status: 'waiting',
      link: { kind: 'family', id: 'milk', name: 'Молоко', store: null },
      ...ADDED,
    });
    expect(family).toMatchObject({
      status: 'waiting',
      product_family_id: 'milk',
      packaged_product_id: null,
      product_id: null,
      family_id: 'milk',
    });
    const product = makeShoppingItem({
      title: 'Vollmilch',
      link: { kind: 'product', id: 'p1', name: 'Vollmilch', store: 'A' },
      ...ADDED,
    });
    expect(product).toMatchObject({
      product_id: 'p1',
      product_family_id: null,
      link: { kind: 'product', store: 'A' },
    });
  });

  it('refuses an empty title', () => {
    expect(() => makeShoppingItem({ title: '  ', ...ADDED })).toThrow();
  });
});

describe('ShoppingItemFieldsSchema', () => {
  const fields = {
    title: 'Молоко',
    note: null,
    quantity: null,
    unit: null,
    status: 'needed',
    target_price: null,
    target_price_basis: 'package',
    preferred_store: null,
    product_family_id: null,
    packaged_product_id: null,
    product_id: null,
  } as const;

  it('rounds, trims, and turns blanks into null', () => {
    expect(
      ShoppingItemFieldsSchema.parse({
        ...fields,
        note: '   ',
        preferred_store: ' A ',
        quantity: 0.35049,
        unit: 'kg',
        target_price: 1.239,
      }),
    ).toMatchObject({
      note: null,
      preferred_store: 'A',
      quantity: 0.35,
      unit: 'kg',
      target_price: 1.24,
    });
  });

  it('drops a unit without a quantity and refuses amounts that round to nothing', () => {
    expect(ShoppingItemFieldsSchema.parse({ ...fields, unit: 'kg' }).unit).toBeNull();
    expect(ShoppingItemFieldsSchema.safeParse({ ...fields, quantity: 0.0001 }).success).toBe(false);
    expect(ShoppingItemFieldsSchema.safeParse({ ...fields, target_price: -1 }).success).toBe(false);
  });

  it('refuses two links', () => {
    expect(
      ShoppingItemFieldsSchema.safeParse({ ...fields, product_id: 'p', product_family_id: 'f' })
        .success,
    ).toBe(false);
  });
});

describe('ShoppingListOverviewSchema', () => {
  const overview = {
    generated_at: '2026-06-10T10:00:00+00:00',
    items: [makeShoppingItem({ title: 'Молоко', ...ADDED })],
    preferences: [],
    opening_hours: [
      { store: 'A', weekday: 1, closed: false, opens_at: '07:00', closes_at: '24:00' },
    ],
    hours_exceptions: [],
    stores: ['A'],
    advice: {
      id: 'x',
      body: 'Порада',
      items: [{ text: 'Молоко', store: 'A' }, 'щось', { wrong: true }, { text: '  ' }],
      valid_until: '2026-06-11T10:00:00+00:00',
      created_at: '2026-06-10T10:00:00+00:00',
    },
  };

  it('accepts midnight closing and drops malformed advice entries only', () => {
    const parsed = ShoppingListOverviewSchema.parse(overview);
    expect(parsed.opening_hours[0]!.closes_at).toBe('24:00');
    expect(parsed.advice?.items).toEqual([{ text: 'Молоко', store: 'A' }]);
  });

  it('rejects an unknown status', () => {
    const broken = { ...overview, items: [{ ...overview.items[0], status: 'lost' }] };
    expect(ShoppingListOverviewSchema.safeParse(broken).success).toBe(false);
  });
});
