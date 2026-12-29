import type { StoreOpeningHours } from '@finance-tracker/domain';

/** One weekday in the form. Both times empty and not closed = unknown. */
export type DayDraft = { closed: boolean; opens_at: string; closes_at: string };

// <input type="time"> has no 24:00; a store that closes "at 00:00" closes at midnight.
export const closingFromInput = (time: string) => (time === '00:00' ? '24:00' : time);
const closingToInput = (time: string) => (time === '24:00' ? '00:00' : time);

/** Seven days, Monday first. */
export function weekDraft(days: readonly StoreOpeningHours[]): DayDraft[] {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
    const day = days.find((entry) => entry.weekday === weekday);
    return {
      closed: day?.closed ?? false,
      opens_at: day?.opens_at ?? '',
      closes_at: closingToInput(day?.closes_at ?? ''),
    };
  });
}

export function isValidDay(day: DayDraft): boolean {
  if (day.closed || (day.opens_at === '' && day.closes_at === '')) return true;
  return (
    day.opens_at !== '' && day.closes_at !== '' && day.opens_at < closingFromInput(day.closes_at)
  );
}

export function copyMondayToSaturday(week: readonly DayDraft[]): DayDraft[] {
  const [monday] = week;
  return week.map((day, index) => (monday && index < 6 ? { ...monday } : day));
}

/** The days that differ from where the editor started: to write, and to forget. */
export function changedWeek(
  store: string,
  original: readonly DayDraft[],
  week: readonly DayDraft[],
): { saved: StoreOpeningHours[]; cleared_weekdays: number[] } {
  const saved: StoreOpeningHours[] = [];
  const cleared_weekdays: number[] = [];
  week.forEach((day, index) => {
    const before = original[index];
    if (
      before?.closed === day.closed &&
      before.opens_at === day.opens_at &&
      before.closes_at === day.closes_at
    ) {
      return;
    }
    const weekday = index + 1;
    if (!day.closed && day.opens_at === '') {
      cleared_weekdays.push(weekday);
      return;
    }
    saved.push({
      store,
      weekday,
      closed: day.closed,
      opens_at: day.closed ? null : day.opens_at,
      closes_at: day.closed ? null : closingFromInput(day.closes_at),
    });
  });
  return { saved, cleared_weekdays };
}
