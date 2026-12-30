// Making old shelf prices comparable (ADR-0039). Prices are facts from receipts;
// everything derived from them (per kg / l / piece, "cheapest", "old") is decided
// here. No price is ever invented: an unknown package size stays a package price.

import { roundMoney } from './money';
import type { PriceBasis, ShoppingListItem, ShoppingPrice } from './shopping-list';
import { daysBetweenIso } from './time';

/** Prices older than this are shown as old and lose to any newer one. */
export const STALE_PRICE_DAYS = 60;

export type PackageSize = { amount: number; basis: Exclude<PriceBasis, 'package'> };

export type ComparablePrice = {
  amount: number;
  basis: PriceBasis;
  /** Where the size comes from; null for a plain package price. */
  size_source: 'weighed' | 'catalogue' | 'name' | null;
};

export type StorePrice = {
  store: string;
  product_name: string;
  date: string;
  currency: string;
  shelf_price: number;
  /** What was paid with that day's discount, or null when there was none. */
  discounted_price: number | null;
  comparable: ComparablePrice;
  is_stale: boolean;
};

const UNIT_TO_BASIS = {
  g: { basis: 'kg', factor: 0.001 },
  kg: { basis: 'kg', factor: 1 },
  ml: { basis: 'l', factor: 0.001 },
  cl: { basis: 'l', factor: 0.01 },
  l: { basis: 'l', factor: 1 },
  pcs: { basis: 'pcs', factor: 1 },
} as const;
type SizeUnit = keyof typeof UNIT_TO_BASIS;

const MEASURE =
  /(?<![\p{L}\d.,])(?:(\d{1,2})\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|ml|cl|l)(?![\p{L}\d])/giu;
const MULTIPACK = /(?<![\p{L}\d.,])(\d{1,2})er(?![\p{L}\d])/iu;
const PIECES = /(?<![\p{L}\d.,])(\d{1,3})\s*(?:stück|stueck|stk|st)(?![\p{L}\d])/iu;

function toPackageSize(value: number, unit: SizeUnit): PackageSize | null {
  const { basis, factor } = UNIT_TO_BASIS[unit];
  const amount = value * factor;
  return amount > 0 ? { amount, basis } : null;
}

function parseMeasure(text: string, unit: string): number {
  // "1.000 g" on a German label is a thousand, "1.5 l" is one and a half.
  const isThousand = (unit === 'g' || unit === 'ml') && /^\d{1,3}\.\d{3}$/.test(text);
  return Number(isThousand ? text.replace('.', '') : text.replace(',', '.'));
}

/**
 * The net size printed in a receipt label: "Joghurt 500g", "Cola 6x1,5l", "Eier
 * 10 St". Anything that can be read in two ways ("Cola 6er 1,5l": one bottle or
 * six?) is unknown.
 */
export function packageSizeFromName(name: string): PackageSize | null {
  const measures = [...name.matchAll(MEASURE)];
  const multipack = MULTIPACK.exec(name);
  if (measures.length > 1 || (measures.length === 1 && multipack)) return null;

  const [measure] = measures;
  if (measure) {
    const unit = (measure[3] ?? '').toLowerCase() as SizeUnit;
    return toPackageSize(Number(measure[1] ?? 1) * parseMeasure(measure[2] ?? '', unit), unit);
  }
  const pieces = PIECES.exec(name) ?? multipack;
  return pieces ? toPackageSize(Number(pieces[1]), 'pcs') : null;
}

export function comparablePrice(price: ShoppingPrice): ComparablePrice {
  if (price.sold_by_weight) {
    const basis = price.package_unit === 'l' || price.package_unit === 'ml' ? 'l' : 'kg';
    return { amount: roundMoney(price.unit_price), basis, size_source: 'weighed' };
  }
  const catalogue =
    price.package_size !== null && price.package_unit !== null
      ? toPackageSize(price.package_size, price.package_unit)
      : null;
  const size = catalogue ?? packageSizeFromName(price.product_name);
  if (!size) {
    return { amount: roundMoney(price.unit_price), basis: 'package', size_source: null };
  }
  return {
    amount: roundMoney(price.unit_price / size.amount),
    basis: size.basis,
    size_source: catalogue ? 'catalogue' : 'name',
  };
}

function toStorePrice(price: ShoppingPrice, today: string): StorePrice {
  return {
    store: price.store,
    product_name: price.product_name,
    date: price.date,
    currency: price.currency,
    shelf_price: roundMoney(price.unit_price),
    discounted_price:
      price.paid_unit_price < price.unit_price ? roundMoney(price.paid_unit_price) : null,
    comparable: comparablePrice(price),
    is_stale: daysBetweenIso(price.date, today) > STALE_PRICE_DAYS,
  };
}

function newestPerKey(
  prices: readonly StorePrice[],
  keyOf: (price: StorePrice) => string,
): StorePrice[] {
  const newest = new Map<string, StorePrice>();
  for (const price of prices) {
    const key = keyOf(price);
    const known = newest.get(key);
    if (!known || price.date > known.date) newest.set(key, price);
  }
  return [...newest.values()];
}

// The database already leaves these out; a refund or a coupon must never win a
// comparison even if a future query forgets to.
function realPrices(item: ShoppingListItem, today: string): StorePrice[] {
  return item.prices
    .filter((price) => price.unit_price > 0 && price.paid_unit_price > 0)
    .map((price) => toStorePrice(price, today));
}

/** The latest price in every store, newest first. */
export function latestStorePrices(item: ShoppingListItem, today: string): StorePrice[] {
  return newestPerKey(realPrices(item, today), (price) => price.store).sort(
    (a, b) => b.date.localeCompare(a.date) || a.store.localeCompare(b.store),
  );
}

const BASIS_ORDER: readonly PriceBasis[] = ['kg', 'l', 'pcs', 'package'];

/**
 * Prices that may honestly be compared, cheapest first; empty when there are none.
 * Same basis and currency only. A package price is comparable only for the very
 * same product, never between two different products of a family. If any price is
 * recent, old ones do not take part.
 */
export function comparableStorePrices(item: ShoppingListItem, today: string): StorePrice[] {
  const isSameProduct = item.link !== null && item.link.kind !== 'family';
  const candidates = realPrices(item, today).filter(
    (price) => isSameProduct || price.comparable.basis !== 'package',
  );
  const recent = candidates.filter((price) => !price.is_stale);

  const groups = new Map<string, StorePrice[]>();
  const newest = newestPerKey(
    recent.length > 0 ? recent : candidates,
    (price) => `${price.store}|${price.comparable.basis}|${price.currency}`,
  );
  for (const price of newest) {
    const key = `${price.comparable.basis}|${price.currency}`;
    groups.set(key, [...(groups.get(key) ?? []), price]);
  }
  const [largest] = [...groups.values()].sort(
    (a, b) =>
      b.length - a.length ||
      BASIS_ORDER.indexOf(a[0]!.comparable.basis) - BASIS_ORDER.indexOf(b[0]!.comparable.basis),
  );
  return (largest ?? []).sort(
    (a, b) => a.comparable.amount - b.comparable.amount || b.date.localeCompare(a.date),
  );
}

/** Whether the last recent shelf price already meets the target; null = cannot tell. */
export function meetsTargetPrice(item: ShoppingListItem, price: StorePrice): boolean | null {
  if (item.target_price === null || price.currency !== 'EUR' || price.is_stale) return null;
  if (item.target_price_basis === 'package') return price.shelf_price <= item.target_price;
  if (price.comparable.basis !== item.target_price_basis) return null;
  return price.comparable.amount <= item.target_price;
}
