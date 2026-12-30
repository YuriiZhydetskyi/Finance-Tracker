import type { StorePrice } from '@finance-tracker/domain';
import {
  describeComparable,
  describeOpenState,
  describeReason,
  formatDay,
  formatQuantity,
} from './labels';

const TODAY = '2026-06-10';
const plain = (text: string | null) => text?.replace(/\s/g, ' ') ?? null;

const price = (comparable: StorePrice['comparable']): StorePrice => ({
  store: 'A',
  product_name: 'X',
  date: '2026-06-01',
  currency: 'EUR',
  shelf_price: 2,
  discounted_price: null,
  comparable,
  is_stale: false,
});

describe('labels', () => {
  it('shows the year only when it is another one', () => {
    expect(formatDay('2026-06-05', TODAY)).toMatch(/^5 черв\.?$/);
    expect(formatDay('2025-12-31', TODAY)).toMatch(/2025/);
  });

  it('formats quantities with and without a unit', () => {
    expect(formatQuantity({ quantity: 1.5, unit: 'l' })).toBe('1,5 л');
    expect(formatQuantity({ quantity: 3, unit: null })).toBe('× 3');
    expect(formatQuantity({ quantity: null, unit: null })).toBeNull();
  });

  it('labels a price whose package size is unknown', () => {
    expect(describeComparable(price({ amount: 2, basis: 'package', size_source: null }))).toBe(
      'за упаковку, розмір невідомий',
    );
    expect(
      plain(describeComparable(price({ amount: 4, basis: 'kg', size_source: 'name' }))),
    ).toMatch(/^4,00 .+\/кг, розмір з назви$/);
    expect(
      describeComparable(price({ amount: 2, basis: 'kg', size_source: 'weighed' })),
    ).toBeNull();
  });

  it('explains a cheaper store with amount, date and age', () => {
    const text = plain(
      describeReason(
        {
          kind: 'cheaper',
          saving: 0.6,
          basis: 'package',
          currency: 'EUR',
          than_store: 'B',
          price_date: '2026-06-01',
          is_stale: true,
        },
        TODAY,
      ),
    );
    expect(text).toMatch(
      /^1 черв\.? тут було дешевше на 0,60 .+ за упаковку, ніж у B, ціни старі$/,
    );
  });

  it('says when a store closes, opens, or is unknown', () => {
    const open = { state: 'open', closes_at: '20:00', note: null } as const;
    expect(describeOpenState({ ...open, minutes_left: 61 }, TODAY)).toBe('відчинено до 20:00');
    expect(describeOpenState({ ...open, minutes_left: 45 }, TODAY)).toBe(
      'відчинено до 20:00, ще 45 хв',
    );
    expect(describeOpenState({ ...open, closes_at: '24:00', minutes_left: 300 }, TODAY)).toBe(
      'відчинено до опівночі',
    );
    const closed = (date: string, note: string | null = null) =>
      describeOpenState({ state: 'closed', opens_next: { date, time: '07:00' }, note }, TODAY);
    expect(closed(TODAY)).toBe('зачинено, відчиниться о 07:00');
    expect(closed('2026-06-11', 'Свято')).toBe('зачинено (Свято), відчиниться завтра о 07:00');
    expect(closed('2026-06-15')).toMatch(/^зачинено, відчиниться пн, 15 черв\.? о 07:00$/);
    expect(describeOpenState({ state: 'unknown' }, TODAY)).toBe('години роботи не вказані');
  });
});
