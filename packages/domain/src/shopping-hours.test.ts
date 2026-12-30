import { describe, expect, it } from 'vitest';
import { berlinDate, berlinInstant, isoWeekday, storeOpenState } from './shopping-hours';
import type { StoreHoursException, StoreOpeningHours } from './shopping-list';

const STORE = 'Testmarkt';

function week(
  hours: [string, string] | null,
  overrides: Record<number, [string, string] | null> = {},
): StoreOpeningHours[] {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
    const day = weekday in overrides ? overrides[weekday] : hours;
    return {
      store: STORE,
      weekday,
      closed: !day,
      opens_at: day?.[0] ?? null,
      closes_at: day?.[1] ?? null,
    };
  });
}

function exception(fields: Partial<StoreHoursException>): StoreHoursException {
  return {
    id: 'x',
    store: null,
    date: '2026-06-10',
    closed: true,
    opens_at: null,
    closes_at: null,
    note: null,
    ...fields,
  };
}

// 2026-06-10 is a Wednesday; Berlin is UTC+2 in summer, UTC+1 in winter.
const at = (iso: string) => new Date(iso);

describe('Berlin wall clock', () => {
  it('converts in both directions in summer and winter', () => {
    expect(berlinInstant('2026-06-10', '20:00').toISOString()).toBe('2026-06-10T18:00:00.000Z');
    expect(berlinInstant('2026-01-10', '20:00').toISOString()).toBe('2026-01-10T19:00:00.000Z');
    expect(berlinDate(at('2026-06-10T21:59:59Z'))).toBe('2026-06-10');
    expect(berlinDate(at('2026-06-10T22:00:00Z'))).toBe('2026-06-11');
    expect(berlinDate(at('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
  });

  it('is right on both sides of a clock change', () => {
    expect(berlinInstant('2026-03-29', '00:00').toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(berlinInstant('2026-03-29', '07:00').toISOString()).toBe('2026-03-29T05:00:00.000Z');
    expect(berlinInstant('2026-03-29', '24:00').toISOString()).toBe('2026-03-29T22:00:00.000Z');
    expect(berlinInstant('2026-10-25', '00:00').toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(berlinInstant('2026-10-25', '07:00').toISOString()).toBe('2026-10-25T06:00:00.000Z');
    expect(berlinInstant('2026-10-25', '24:00').toISOString()).toBe('2026-10-25T23:00:00.000Z');
  });

  it('numbers weekdays from Monday', () => {
    expect(isoWeekday('2026-06-08')).toBe(1);
    expect(isoWeekday('2026-06-14')).toBe(7);
  });
});

describe('storeOpenState', () => {
  it('is open between opening and closing, and closed from the closing minute', () => {
    const hours = week(['07:00', '20:00']);
    expect(storeOpenState(STORE, hours, [], at('2026-06-10T05:00:00Z'))).toMatchObject({
      state: 'open',
      closes_at: '20:00',
      minutes_left: 780,
    });
    expect(storeOpenState(STORE, hours, [], at('2026-06-10T17:59:30Z'))).toMatchObject({
      state: 'open',
      minutes_left: 1,
    });
    expect(storeOpenState(STORE, hours, [], at('2026-06-10T18:00:00Z'))).toEqual({
      state: 'closed',
      opens_next: { date: '2026-06-11', time: '07:00' },
      note: null,
    });
  });

  it('before opening points to today', () => {
    expect(
      storeOpenState(STORE, week(['07:00', '20:00']), [], at('2026-06-10T04:00:00Z')),
    ).toMatchObject({ state: 'closed', opens_next: { date: '2026-06-10', time: '07:00' } });
  });

  it('treats 24:00 as midnight', () => {
    expect(
      storeOpenState(STORE, week(['07:00', '24:00']), [], at('2026-06-10T21:30:00Z')),
    ).toMatchObject({ state: 'open', closes_at: '24:00', minutes_left: 30 });
  });

  it('skips a closed Sunday', () => {
    const hours = week(['07:00', '20:00'], { 7: null });
    expect(storeOpenState(STORE, hours, [], at('2026-06-13T19:00:00Z'))).toMatchObject({
      state: 'closed',
      opens_next: { date: '2026-06-15', time: '07:00' },
    });
    expect(storeOpenState(STORE, hours, [], at('2026-06-14T10:00:00Z')).state).toBe('closed');
  });

  it('counts real minutes on the days the clocks change', () => {
    const allDay = week(['00:00', '24:00']);
    const minutesLeft = (now: string) => {
      const state = storeOpenState(STORE, allDay, [], at(now));
      return state.state === 'open' ? state.minutes_left : null;
    };
    expect(minutesLeft('2026-03-28T23:00:00Z')).toBe(23 * 60);
    expect(minutesLeft('2026-10-24T22:00:00Z')).toBe(25 * 60);
  });

  it('says unknown when the day has no hours, instead of closed', () => {
    expect(storeOpenState(STORE, [], [], at('2026-06-10T10:00:00Z'))).toEqual({ state: 'unknown' });
    expect(
      storeOpenState('Other', week(['07:00', '20:00']), [], at('2026-06-10T10:00:00Z')),
    ).toEqual({ state: 'unknown' });
  });

  it('does not guess the next opening across an unknown day', () => {
    const wednesdayOnly = week(['07:00', '20:00']).filter((day) => day.weekday === 3);
    expect(storeOpenState(STORE, wednesdayOnly, [], at('2026-06-10T19:00:00Z'))).toMatchObject({
      state: 'closed',
      opens_next: null,
    });
  });

  it('a holiday closes every store, a store-specific row wins over it', () => {
    const hours = week(['07:00', '20:00']);
    const holiday = exception({ note: 'Свято' });
    const noon = at('2026-06-10T10:00:00Z');
    expect(storeOpenState(STORE, hours, [holiday], noon)).toEqual({
      state: 'closed',
      opens_next: { date: '2026-06-11', time: '07:00' },
      note: 'Свято',
    });
    const own = exception({ store: STORE, closed: false, opens_at: '10:00', closes_at: '14:00' });
    expect(storeOpenState(STORE, hours, [holiday, own], noon)).toMatchObject({
      state: 'open',
      closes_at: '14:00',
    });
    expect(storeOpenState(STORE, hours, [exception({ store: 'Other' })], noon).state).toBe('open');
  });

  it('shortened hours for all stores do not open one that is closed that weekday', () => {
    const shortened = exception({
      date: '2026-06-14',
      closed: false,
      opens_at: '08:00',
      closes_at: '14:00',
    });
    const sunday = at('2026-06-14T08:00:00Z');
    expect(
      storeOpenState(STORE, week(['07:00', '20:00'], { 7: null }), [shortened], sunday).state,
    ).toBe('closed');
    expect(storeOpenState(STORE, week(['07:00', '20:00']), [shortened], sunday)).toMatchObject({
      state: 'open',
      closes_at: '14:00',
    });
  });
});
