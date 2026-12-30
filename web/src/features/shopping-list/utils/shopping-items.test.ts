import { ShoppingItemFieldsSchema, makeShoppingItem } from '@finance-tracker/domain';
import {
  changedFields,
  familyByName,
  findListed,
  parseAmount,
  summarizeWeek,
} from './shopping-items';
import { changedWeek, copyMondayToSaturday, isValidDay, weekDraft } from './week-draft';

const item = (title: string, familyId: string | null = null) =>
  makeShoppingItem({
    title,
    link: familyId ? { kind: 'family', id: familyId, name: title, store: null } : null,
    added_by: 'a@example.com',
    created_at: '2026-06-10T10:00:00Z',
  });

describe('changedFields', () => {
  it('contains only what differs', () => {
    const original = item('Молоко');
    const fields = ShoppingItemFieldsSchema.parse({ ...original, quantity: 2, unit: 'l' });
    expect(changedFields(original, fields)).toEqual({ quantity: 2, unit: 'l' });
    expect(changedFields(original, ShoppingItemFieldsSchema.parse(original))).toEqual({});
  });
});

describe('parseAmount', () => {
  it.each([
    ['1,5', 1.5],
    [' 2.25 ', 2.25],
    ['', null],
    ['два', NaN],
  ])('%j', (text, expected) => {
    expect(parseAmount(text)).toEqual(expected);
  });
});

describe('findListed', () => {
  const items = [
    item('Молоко', 'milk'),
    item('Стрічка'),
    { ...item('Сіль'), status: 'bought' as const },
  ];
  it('matches by link, or by words when there is none, among open items only', () => {
    expect(findListed(items, { title: 'Будь-яке', link_id: 'milk' })?.title).toBe('Молоко');
    expect(findListed(items, { title: ' стрічка ', link_id: null })?.title).toBe('Стрічка');
    expect(findListed(items, { title: 'Стрічка', link_id: 'ribbon' })).toBeUndefined();
    expect(findListed(items, { title: 'Сіль', link_id: null })).toBeUndefined();
  });
});

describe('familyByName', () => {
  const families = [{ id: 'milk', name_uk: 'Молоко', name_en: 'Milk', name_de: 'Milch' }];
  it('needs the whole name, in any language', () => {
    expect(familyByName(families, 'MILCH')?.id).toBe('milk');
    expect(familyByName(families, 'молоко')?.id).toBe('milk');
    expect(familyByName(families, 'молоко безлактозне')).toBeUndefined();
  });
});

describe('opening hours form', () => {
  const days = [1, 2, 3, 4, 5, 6].map((weekday) => ({
    store: 'A',
    weekday,
    closed: false,
    opens_at: '07:00',
    closes_at: weekday === 6 ? '24:00' : '20:00',
  }));

  it('summarises equal days as a range and shows what is unknown', () => {
    expect(summarizeWeek(days)).toBe('пн–пт 07:00–20:00, сб 07:00–24:00, нд ?');
  });

  it('shows midnight as 00:00 and writes it back as 24:00', () => {
    const original = weekDraft(days);
    expect(original[5]).toMatchObject({ closes_at: '00:00' });
    expect(isValidDay(original[5]!)).toBe(true);
    const week = original.map((day, index) =>
      index === 6 ? { closed: false, opens_at: '10:00', closes_at: '00:00' } : day,
    );
    expect(changedWeek('A', original, week)).toEqual({
      saved: [{ store: 'A', weekday: 7, closed: false, opens_at: '10:00', closes_at: '24:00' }],
      cleared_weekdays: [],
    });
  });

  it('writes only changed days and forgets emptied ones', () => {
    const original = weekDraft(days);
    const week = original.map((day, index) => {
      if (index === 0) return { closed: false, opens_at: '', closes_at: '' };
      return index === 1 ? { closed: true, opens_at: '', closes_at: '' } : day;
    });
    expect(changedWeek('A', original, week)).toEqual({
      saved: [{ store: 'A', weekday: 2, closed: true, opens_at: null, closes_at: null }],
      cleared_weekdays: [1],
    });
  });

  it('refuses half a day and copies Monday up to Saturday', () => {
    expect(isValidDay({ closed: false, opens_at: '08:00', closes_at: '' })).toBe(false);
    expect(isValidDay({ closed: false, opens_at: '20:00', closes_at: '08:00' })).toBe(false);
    const copied = copyMondayToSaturday(weekDraft(days));
    expect(copied[5]).toEqual(copied[0]);
    expect(copied[6]).toEqual({ closed: false, opens_at: '', closes_at: '' });
  });
});
