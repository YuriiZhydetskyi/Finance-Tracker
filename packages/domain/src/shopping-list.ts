// The shape public.shopping_list_overview() returns (ADR-0039). Parsed at the API
// boundary, because the RPC is typed only as Json. Unknown keys are dropped, so a
// newer database never breaks an older page.

import { z } from 'zod';
import { roundMoney, roundQty } from './money';
import { ISO_DATE_SCHEMA, PRODUCT_UNIT_SCHEMA } from './schemas';
import { ulid } from './ulid';

export const SHOPPING_STATUS_SCHEMA = z.enum(['needed', 'waiting', 'bought', 'removed']);
export type ShoppingStatus = z.infer<typeof SHOPPING_STATUS_SCHEMA>;

/** What a price is for. 'package' = as printed on the shelf, size unknown or not needed. */
export const PRICE_BASIS_SCHEMA = z.enum(['package', 'kg', 'l', 'pcs']);
export type PriceBasis = z.infer<typeof PRICE_BASIS_SCHEMA>;

// Postgres `time` allows 24:00 (midnight at the end of the day).
const CLOCK_TIME_SCHEMA = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'Must be HH:MM');

export const ShoppingPriceSchema = z.object({
  store: z.string(),
  product_id: z.string().nullable(),
  product_name: z.string(),
  receipt_id: z.string(),
  date: ISO_DATE_SCHEMA,
  /** Shelf price before any discount. */
  unit_price: z.number(),
  /** What was paid after the discount on that receipt. */
  paid_unit_price: z.number(),
  currency: z.string(),
  sold_by_weight: z.boolean(),
  package_size: z.number().nullable(),
  package_unit: PRODUCT_UNIT_SCHEMA.nullable(),
});
export type ShoppingPrice = z.infer<typeof ShoppingPriceSchema>;

export const ShoppingLinkSchema = z.object({
  kind: z.enum(['family', 'card', 'product']),
  name: z.string().nullable(),
  /** Only for a store's own product. */
  store: z.string().nullable(),
});
export type ShoppingLink = z.infer<typeof ShoppingLinkSchema>;

export const ShoppingListItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  note: z.string().nullable(),
  quantity: z.number().nullable(),
  unit: PRODUCT_UNIT_SCHEMA.nullable(),
  status: SHOPPING_STATUS_SCHEMA,
  /** What an undo returns to; null while the item is open. */
  previous_status: z.enum(['needed', 'waiting']).nullable(),
  target_price: z.number().nullable(),
  target_price_basis: PRICE_BASIS_SCHEMA,
  preferred_store: z.string().nullable(),
  product_family_id: z.string().nullable(),
  packaged_product_id: z.string().nullable(),
  product_id: z.string().nullable(),
  link: ShoppingLinkSchema.nullable(),
  /** The family of whatever the item is tied to; store preferences go by it. */
  family_id: z.string().nullable(),
  family_name: z.string().nullable(),
  added_by: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  bought_at: z.string().nullable(),
  bought_source: z.enum(['manual', 'receipt']).nullable(),
  bought_by: z.string().nullable(),
  bought_receipt: z.object({ id: z.string(), store: z.string(), date: ISO_DATE_SCHEMA }).nullable(),
  suggested_purchase: z
    .object({
      receipt_id: z.string(),
      store: z.string(),
      date: ISO_DATE_SCHEMA,
      product_name: z.string(),
    })
    .nullable(),
  prices: z.array(ShoppingPriceSchema),
});
export type ShoppingListItem = z.infer<typeof ShoppingListItemSchema>;

export const StorePreferenceSchema = z.object({
  product_family_id: z.string(),
  family_name: z.string().nullable(),
  stores: z.array(z.string()),
  note: z.string().nullable(),
  updated_at: z.string(),
});
export type StorePreference = z.infer<typeof StorePreferenceSchema>;

export const StoreOpeningHoursSchema = z.object({
  store: z.string(),
  /** ISO weekday, 1 = Monday. */
  weekday: z.number().int().min(1).max(7),
  closed: z.boolean(),
  opens_at: CLOCK_TIME_SCHEMA.nullable(),
  closes_at: CLOCK_TIME_SCHEMA.nullable(),
});
export type StoreOpeningHours = z.infer<typeof StoreOpeningHoursSchema>;

export const StoreHoursExceptionSchema = z.object({
  id: z.string(),
  /** null = every store. */
  store: z.string().nullable(),
  date: ISO_DATE_SCHEMA,
  closed: z.boolean(),
  opens_at: CLOCK_TIME_SCHEMA.nullable(),
  closes_at: CLOCK_TIME_SCHEMA.nullable(),
  note: z.string().nullable(),
});
export type StoreHoursException = z.infer<typeof StoreHoursExceptionSchema>;

const ShoppingAdviceItemSchema = z.object({
  text: z.string().trim().min(1),
  item_id: z.string().nullish(),
  store: z.string().nullish(),
});
export type ShoppingAdviceItem = z.infer<typeof ShoppingAdviceItemSchema>;

export const ShoppingAdviceSchema = z.object({
  id: z.string(),
  body: z.string(),
  // Written by an agent: an entry of another shape is dropped, not a broken page.
  items: z
    .array(ShoppingAdviceItemSchema.nullable().catch(null))
    .transform((entries) => entries.filter((entry) => entry !== null)),
  valid_until: z.string(),
  created_at: z.string(),
});
export type ShoppingAdvice = z.infer<typeof ShoppingAdviceSchema>;

export const ShoppingListOverviewSchema = z.object({
  generated_at: z.string(),
  items: z.array(ShoppingListItemSchema),
  preferences: z.array(StorePreferenceSchema),
  opening_hours: z.array(StoreOpeningHoursSchema),
  hours_exceptions: z.array(StoreHoursExceptionSchema),
  /** Stores with receipts in the last year, most visited first. */
  stores: z.array(z.string()),
  advice: ShoppingAdviceSchema.nullable(),
});
export type ShoppingListOverview = z.infer<typeof ShoppingListOverviewSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((text) => (text === '' ? null : text));

/** What a person can set on an item. Rounds and trims; everything written goes through it. */
export const ShoppingItemFieldsSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    note: optionalText(1000),
    quantity: z.number().transform(roundQty).pipe(z.number().positive()).nullable(),
    unit: PRODUCT_UNIT_SCHEMA.nullable(),
    status: z.enum(['needed', 'waiting']),
    target_price: z.number().transform(roundMoney).pipe(z.number().positive()).nullable(),
    target_price_basis: PRICE_BASIS_SCHEMA,
    preferred_store: optionalText(200),
    product_family_id: z.string().nullable(),
    packaged_product_id: z.string().nullable(),
    product_id: z.string().nullable(),
  })
  .refine(
    (fields) =>
      [fields.product_family_id, fields.packaged_product_id, fields.product_id].filter(
        (id) => id !== null,
      ).length <= 1,
    { message: 'An item can be tied to one thing only' },
  )
  .transform((fields) => ({ ...fields, unit: fields.quantity === null ? null : fields.unit }));
export type ShoppingItemFields = z.infer<typeof ShoppingItemFieldsSchema>;

export type ShoppingItemInput = {
  title: string;
  status?: ShoppingItemFields['status'];
  link?: { kind: ShoppingLink['kind']; id: string; name: string; store: string | null } | null;
  added_by: string;
  created_at: string;
};

/** A new list item, complete enough to be shown before the server answers. */
export function makeShoppingItem(input: ShoppingItemInput): ShoppingListItem {
  const link = input.link ?? null;
  const fields = ShoppingItemFieldsSchema.parse({
    title: input.title,
    note: null,
    quantity: null,
    unit: null,
    status: input.status ?? 'needed',
    target_price: null,
    target_price_basis: 'package',
    preferred_store: null,
    product_family_id: link?.kind === 'family' ? link.id : null,
    packaged_product_id: link?.kind === 'card' ? link.id : null,
    product_id: link?.kind === 'product' ? link.id : null,
  });
  return {
    ...fields,
    id: ulid(),
    previous_status: null,
    link: link && { kind: link.kind, name: link.name, store: link.store },
    family_id: fields.product_family_id,
    family_name: link?.kind === 'family' ? link.name : null,
    added_by: input.added_by,
    created_at: input.created_at,
    updated_at: input.created_at,
    bought_at: null,
    bought_source: null,
    bought_by: null,
    bought_receipt: null,
    suggested_purchase: null,
    prices: [],
  };
}
