import { makeShoppingItem, type ShoppingListOverview } from '@finance-tracker/domain';
import type { ShoppingChange } from '../types';
import { applyShoppingChange } from './apply-shopping-change';

const AT = '2026-06-10T10:00:00.000Z';
const milk = {
  ...makeShoppingItem({
    title: 'Молоко',
    link: { kind: 'family', id: 'milk', name: 'Молоко', store: null },
    added_by: 'a@example.com',
    created_at: AT,
  }),
  suggested_purchase: {
    receipt_id: 'r1',
    store: 'A',
    date: '2026-06-10',
    product_name: 'Vollmilch',
  },
};
const base: ShoppingListOverview = {
  generated_at: AT,
  items: [milk],
  preferences: [],
  opening_hours: [
    { store: 'A', weekday: 1, closed: false, opens_at: '07:00', closes_at: '20:00' },
    { store: 'A', weekday: 7, closed: true, opens_at: null, closes_at: null },
  ],
  hours_exceptions: [],
  stores: ['A'],
  advice: null,
};
const act = (action: 'buy' | 'remove' | 'restore' | 'dismiss', receipt_id: string | null = null) =>
  ({ type: 'act', item: milk, action, receipt_id, at: AT }) satisfies ShoppingChange;

describe('applyShoppingChange', () => {
  it('gives the same result when it is applied to data that already has the change', () => {
    const changes: ShoppingChange[] = [
      { type: 'add', item: makeShoppingItem({ title: 'Хліб', added_by: 'a', created_at: AT }) },
      act('buy', 'r1'),
      act('remove'),
      act('dismiss', 'r1'),
      { type: 'edit', item: milk, changes: { title: 'Молоко 3,5%', quantity: 2 } },
      {
        type: 'save_preference',
        preference: { product_family_id: 'milk', family_name: 'Молоко', stores: ['A'], note: null },
        expected_updated_at: null,
      },
      {
        type: 'save_hours',
        store: 'A',
        days: [{ store: 'A', weekday: 1, closed: true, opens_at: null, closes_at: null }],
        cleared_weekdays: [7],
      },
      { type: 'delete_hours_exception', id: 'x' },
    ];
    for (const change of changes) {
      const once = applyShoppingChange(base, change);
      expect(applyShoppingChange(once, change)).toEqual(once);
    }
  });

  it('buys with the suggested receipt and undoes back to the earlier status', () => {
    const waiting = { ...base, items: [{ ...milk, status: 'waiting' as const }] };
    const bought = applyShoppingChange(waiting, act('buy', 'r1'));
    expect(bought.items[0]).toMatchObject({
      status: 'bought',
      bought_receipt: { id: 'r1', store: 'A' },
      suggested_purchase: null,
    });
    expect(applyShoppingChange(bought, act('restore')).items[0]).toMatchObject({
      status: 'waiting',
      bought_at: null,
      bought_receipt: null,
    });
  });

  it('brings a removed item back even when the list no longer has it', () => {
    const without = { ...base, items: [] };
    expect(applyShoppingChange(without, act('restore')).items[0]).toMatchObject({
      id: milk.id,
      status: 'needed',
      suggested_purchase: null,
    });
    expect(applyShoppingChange(without, act('buy')).items).toEqual([]);
  });

  it('stops asking about earlier purchases once the item is needed after all', () => {
    const waiting = { ...milk, status: 'waiting' as const };
    const edited = (changes: { status?: 'needed'; note?: string }) =>
      applyShoppingChange({ ...base, items: [waiting] }, { type: 'edit', item: waiting, changes })
        .items[0]?.suggested_purchase;
    expect(edited({ status: 'needed' })).toBeNull();
    expect(edited({ note: 'x' })).toEqual(milk.suggested_purchase);
  });

  it('drops the old prices when the item is tied to something else', () => {
    const edited = applyShoppingChange(base, {
      type: 'edit',
      item: milk,
      changes: { product_family_id: null, product_id: 'p1' },
      link: { kind: 'product', name: 'Vollmilch', store: 'B' },
    }).items[0];
    expect(edited).toMatchObject({
      link: { kind: 'product', store: 'B' },
      family_id: null,
      prices: [],
      suggested_purchase: null,
    });
  });

  it('replaces only the days that were changed', () => {
    const saved = applyShoppingChange(base, {
      type: 'save_hours',
      store: 'A',
      days: [{ store: 'A', weekday: 2, closed: false, opens_at: '08:00', closes_at: '24:00' }],
      cleared_weekdays: [7],
    });
    expect(saved.opening_hours.map((day) => day.weekday)).toEqual([1, 2]);
  });
});
