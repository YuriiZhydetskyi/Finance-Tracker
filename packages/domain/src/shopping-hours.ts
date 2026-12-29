// Is a store open right now? Opening hours are Berlin wall-clock times, `now` is an
// instant. Both ends of a day are turned into instants first, so the answer and the
// minutes left stay right on the days the clocks change and on any device time zone.

import type { StoreHoursException, StoreOpeningHours } from './shopping-list';
import { DEFAULT_TIMEZONE, addDaysIso, isoToUtcDate } from './time';

export type StoreOpenState =
  | { state: 'open'; closes_at: string; minutes_left: number; note: string | null }
  | { state: 'closed'; opens_next: { date: string; time: string } | null; note: string | null }
  | { state: 'unknown' };

const MINUTE_MS = 60_000;
// How far to look for the next opening: a week plus a run of public holidays.
const LOOK_AHEAD_DAYS = 10;

const BERLIN_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: DEFAULT_TIMEZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function berlinWallClockAsUtc(instant: number): number {
  const parts = new Map(
    BERLIN_PARTS.formatToParts(new Date(instant)).map((part) => [part.type, Number(part.value)]),
  );
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? 0;
  return Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
}

/** The calendar date in Berlin at this instant, YYYY-MM-DD. */
export function berlinDate(now: Date): string {
  return new Date(berlinWallClockAsUtc(now.getTime())).toISOString().slice(0, 10);
}

/** The instant at which Berlin clocks show `time` (HH:MM, 24:00 allowed) on `date`. */
export function berlinInstant(date: string, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  const wallClock =
    (isoToUtcDate(date)?.getTime() ?? NaN) + ((hours ?? 0) * 60 + (minutes ?? 0)) * MINUTE_MS;
  const offsetAt = (instant: number) =>
    berlinWallClockAsUtc(instant) - Math.floor(instant / 1000) * 1000;
  // The first guess can land on the other side of a clock change; the second cannot.
  const guess = wallClock - offsetAt(wallClock);
  return new Date(wallClock - offsetAt(guess));
}

/** ISO weekday of a date, 1 = Monday. */
export function isoWeekday(date: string): number {
  const day = isoToUtcDate(date)?.getUTCDay() ?? 0;
  return day === 0 ? 7 : day;
}

type DayHours = { closed: boolean; opens_at: string | null; closes_at: string | null };
type DayPlan = { hours: DayHours; note: string | null };

function dayPlan(
  store: string,
  date: string,
  openingHours: readonly StoreOpeningHours[],
  exceptions: readonly StoreHoursException[],
): DayPlan | null {
  const own = exceptions.find((entry) => entry.date === date && entry.store === store);
  if (own) return { hours: own, note: own.note };

  const weekday = isoWeekday(date);
  const weekly = openingHours.find((entry) => entry.store === store && entry.weekday === weekday);
  const general = exceptions.find((entry) => entry.date === date && entry.store === null);
  // "All stores close at 14:00" does not open one that is closed on this weekday.
  if (general && (general.closed || !weekly?.closed)) return { hours: general, note: general.note };
  return weekly ? { hours: weekly, note: null } : null;
}

export function storeOpenState(
  store: string,
  openingHours: readonly StoreOpeningHours[],
  exceptions: readonly StoreHoursException[],
  now: Date,
): StoreOpenState {
  const today = berlinDate(now);
  const plan = dayPlan(store, today, openingHours, exceptions);
  if (!plan) return { state: 'unknown' };

  const { hours, note } = plan;
  if (!hours.closed && hours.opens_at !== null && hours.closes_at !== null) {
    const opens = berlinInstant(today, hours.opens_at).getTime();
    const closes = berlinInstant(today, hours.closes_at).getTime();
    if (now.getTime() < opens) {
      return { state: 'closed', opens_next: { date: today, time: hours.opens_at }, note };
    }
    if (now.getTime() < closes) {
      const minutes_left = Math.ceil((closes - now.getTime()) / MINUTE_MS);
      return { state: 'open', closes_at: hours.closes_at, minutes_left, note };
    }
  }

  for (let ahead = 1; ahead <= LOOK_AHEAD_DAYS; ahead += 1) {
    const date = addDaysIso(today, ahead);
    const next = dayPlan(store, date, openingHours, exceptions);
    // An unknown day in between: any later opening would be a guess.
    if (!next) break;
    if (!next.hours.closed && next.hours.opens_at !== null) {
      return { state: 'closed', opens_next: { date, time: next.hours.opens_at }, note };
    }
  }
  return { state: 'closed', opens_next: null, note };
}
