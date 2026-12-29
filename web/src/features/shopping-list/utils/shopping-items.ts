import type {
  ShoppingItemFields,
  ShoppingListItem,
  ShoppingListOverview,
  StoreOpeningHours,
} from '@finance-tracker/domain';
import { WEEKDAY_LABEL } from './labels';

const FIELD_KEYS = [
  'title',
  'note',
  'quantity',
  'unit',
  'status',
  'target_price',
  'target_price_basis',
  'preferred_store',
  'product_family_id',
  'packaged_product_id',
  'product_id',
] as const satisfies (keyof ShoppingItemFields)[];

/** Only what was changed, so a field edited by the other person is left alone. */
export function changedFields(
  item: ShoppingListItem,
  fields: ShoppingItemFields,
): Partial<ShoppingItemFields> {
  return Object.fromEntries(
    FIELD_KEYS.filter((key) => fields[key] !== item[key]).map((key) => [key, fields[key]]),
  );
}

/** "1,5" or "1.5"; an empty field is null, anything unreadable is NaN. */
export function parseAmount(text: string): number | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : Number(trimmed.replace(',', '.'));
}

const sameText = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('uk') === b.trim().toLocaleLowerCase('uk');

/** An open item for the same thing: the same link, or the same words. */
export function findListed(
  items: readonly ShoppingListItem[],
  wanted: { title: string; link_id: string | null },
): ShoppingListItem | undefined {
  return items.find(
    (item) =>
      (item.status === 'needed' || item.status === 'waiting') &&
      (wanted.link_id === null
        ? sameText(item.title, wanted.title)
        : [item.product_family_id, item.packaged_product_id, item.product_id].includes(
            wanted.link_id,
          )),
  );
}

type FamilyNames = { id: string; name_uk: string; name_en: string; name_de: string };

/** The family whose name was typed in full, in any of the three languages. */
export function familyByName<T extends FamilyNames>(
  families: readonly T[],
  text: string,
): T | undefined {
  return families.find((family) =>
    [family.name_uk, family.name_de, family.name_en].some((name) => sameText(name, text)),
  );
}

/** Every store name worth offering, most visited first. */
export function knownStores(overview: ShoppingListOverview): string[] {
  return [
    ...new Set([
      ...overview.stores,
      ...overview.opening_hours.map((day) => day.store),
      ...overview.preferences.flatMap((preference) => preference.stores),
    ]),
  ];
}

function describeDay(day: StoreOpeningHours | undefined): string {
  if (!day) return '?';
  return day.closed ? 'зачинено' : `${day.opens_at ?? ''}–${day.closes_at ?? ''}`;
}

/** "пн–сб 07:00–20:00, нд зачинено"; a day nobody filled in is "?". */
export function summarizeWeek(days: readonly StoreOpeningHours[]): string {
  const ranges: { from: number; to: number; text: string }[] = [];
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const text = describeDay(days.find((day) => day.weekday === weekday));
    const last = ranges.at(-1);
    if (last?.text === text) last.to = weekday;
    else ranges.push({ from: weekday, to: weekday, text });
  }
  const label = (weekday: number) => WEEKDAY_LABEL[weekday - 1] ?? '';
  return ranges
    .map(({ from, to, text }) =>
      from === to ? `${label(from)} ${text}` : `${label(from)}–${label(to)} ${text}`,
    )
    .join(', ');
}
