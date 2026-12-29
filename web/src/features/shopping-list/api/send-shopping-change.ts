import type { Json } from '@/shared/types/database.types';
import { supabase } from '@/shared/lib/supabase-client';
import { wrapError } from '@/shared/utils/wrap-error';
import type { StoreHoursException, StorePreference } from '@finance-tracker/domain';
import type { ShoppingChange } from '../types';

/** The other person changed the same thing first; nothing was written. */
export class ShoppingConflictError extends Error {
  override readonly name = 'ShoppingConflictError';
}

const ITEM_CONFLICT =
  'Це поле щойно змінили на іншому пристрої. Закрий і відкрий позицію, щоб побачити нову версію';
const PREFERENCE_CONFLICT =
  'Хтось щойно змінив це на іншому пристрої, тому твою зміну не збережено. Перевір список і повтори, якщо треба';

/** True when the request never got an answer: worth repeating, every change is idempotent. */
export function isNetworkFailure(error: unknown): boolean {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return typeof cause === 'object' && cause !== null && (cause as { code?: unknown }).code === '';
}

/** What the database makes of the typed store names: canonical, without repeats. */
async function canonicalStores(stores: readonly string[]): Promise<string[]> {
  const names = await Promise.all(
    stores.map(async (store) => {
      const { data, error } = await supabase.rpc('canonical_store_name', { p_store: store });
      if (error) throw wrapError('Не вдалося перевірити назву магазину', error);
      return data;
    }),
  );
  return [...new Set(names.filter((name) => name !== ''))];
}

// A change that was saved while its answer got lost is sent again, and then finds
// its own result where it expected the old version. Only the stored row can tell
// that from a change made by the other person.

async function readPreference(product_family_id: string) {
  const { data, error } = await supabase
    .from('shopping_store_preferences')
    .select('stores, note')
    .eq('product_family_id', product_family_id)
    .maybeSingle();
  if (error) throw wrapError('Не вдалося перевірити вподобання', error);
  return data;
}

async function isPreferenceSaved({
  product_family_id,
  stores,
  note,
}: Omit<StorePreference, 'updated_at'>): Promise<boolean> {
  const row = await readPreference(product_family_id);
  if (row?.note !== note) return false;
  const sent = await canonicalStores(stores);
  return row.stores.length === sent.length && row.stores.every((name, i) => name === sent[i]);
}

async function isExceptionSaved(exception: StoreHoursException): Promise<boolean> {
  const { data, error } = await supabase
    .from('store_hours_exceptions')
    .select('id, store, closed, opens_at, closes_at, note')
    .eq('date', exception.date);
  if (error) throw wrapError('Не вдалося перевірити винятки', error);
  // The id is made in the browser, so this very row can only be ours.
  if (data.some((row) => row.id === exception.id)) return true;
  const [store = null] = exception.store === null ? [] : await canonicalStores([exception.store]);
  return data.some(
    (row) =>
      row.store === store &&
      row.closed === exception.closed &&
      (row.opens_at?.slice(0, 5) ?? null) === exception.opens_at &&
      (row.closes_at?.slice(0, 5) ?? null) === exception.closes_at &&
      row.note === exception.note,
  );
}

export async function sendShoppingChange(change: ShoppingChange): Promise<void> {
  switch (change.type) {
    case 'add': {
      const { item } = change;
      // The id is made in the browser, so a repeated request finds its own row and
      // does nothing. added_by comes from the session.
      const { error } = await supabase.from('shopping_list_items').upsert(
        {
          id: item.id,
          title: item.title,
          note: item.note,
          quantity: item.quantity,
          unit: item.unit,
          status: item.status,
          target_price: item.target_price,
          target_price_basis: item.target_price_basis,
          preferred_store: item.preferred_store,
          product_family_id: item.product_family_id,
          packaged_product_id: item.packaged_product_id,
          product_id: item.product_id,
        },
        { onConflict: 'id', ignoreDuplicates: true },
      );
      if (error) throw wrapError('Не вдалося додати', error);
      return;
    }
    case 'edit': {
      const { item, changes } = change;
      const expected = Object.fromEntries(
        (Object.keys(changes) as (keyof typeof changes)[]).map((key) => [key, item[key]]),
      );
      const { error } = await supabase.rpc('update_shopping_item', {
        p_id: item.id,
        p_changes: changes as Json,
        p_expected: expected as Json,
      });
      if (error?.code === 'PT409') throw new ShoppingConflictError(ITEM_CONFLICT, { cause: error });
      if (error) throw wrapError('Не вдалося зберегти', error);
      return;
    }
    case 'act': {
      const { error } = await supabase.rpc('apply_shopping_item_action', {
        p_id: change.item.id,
        p_action: change.action,
        ...(change.receipt_id !== null && { p_receipt_id: change.receipt_id }),
      });
      if (error) throw wrapError('Не вдалося зберегти', error);
      return;
    }
    case 'save_preference': {
      const { product_family_id, stores, note } = change.preference;
      if (change.expected_updated_at === null) {
        const { error } = await supabase
          .from('shopping_store_preferences')
          .insert({ product_family_id, stores, note });
        if (error?.code === '23505') {
          if (await isPreferenceSaved(change.preference)) return;
          throw new ShoppingConflictError(PREFERENCE_CONFLICT, { cause: error });
        }
        if (error) throw wrapError('Не вдалося зберегти вподобання', error);
        return;
      }
      const { data, error } = await supabase
        .from('shopping_store_preferences')
        .update({ stores, note })
        .eq('product_family_id', product_family_id)
        .eq('updated_at', change.expected_updated_at)
        .select('product_family_id');
      if (error) throw wrapError('Не вдалося зберегти вподобання', error);
      if (data.length === 0 && !(await isPreferenceSaved(change.preference))) {
        throw new ShoppingConflictError(PREFERENCE_CONFLICT);
      }
      return;
    }
    case 'delete_preference': {
      const { data, error } = await supabase
        .from('shopping_store_preferences')
        .delete()
        .eq('product_family_id', change.preference.product_family_id)
        .eq('updated_at', change.preference.updated_at)
        .select('product_family_id');
      if (error) throw wrapError('Не вдалося прибрати вподобання', error);
      if (data.length === 0 && (await readPreference(change.preference.product_family_id))) {
        throw new ShoppingConflictError(PREFERENCE_CONFLICT);
      }
      return;
    }
    case 'save_hours': {
      if (change.days.length > 0) {
        const { error } = await supabase
          .from('store_opening_hours')
          .upsert(change.days, { onConflict: 'store,weekday' });
        if (error) throw wrapError('Не вдалося зберегти години роботи', error);
      }
      if (change.cleared_weekdays.length > 0) {
        const { error } = await supabase
          .from('store_opening_hours')
          .delete()
          .eq('store', change.store)
          .in('weekday', change.cleared_weekdays);
        if (error) throw wrapError('Не вдалося очистити години роботи', error);
      }
      return;
    }
    case 'add_hours_exception': {
      const { error } = await supabase.from('store_hours_exceptions').insert(change.exception);
      if (error?.code === '23505') {
        if (await isExceptionSaved(change.exception)) return;
        throw new ShoppingConflictError(
          'Для цієї дати й магазину вже є виняток. Прибери його, щоб записати інший',
          { cause: error },
        );
      }
      if (error) throw wrapError('Не вдалося зберегти виняток', error);
      return;
    }
    case 'delete_hours_exception': {
      const { error } = await supabase.from('store_hours_exceptions').delete().eq('id', change.id);
      if (error) throw wrapError('Не вдалося прибрати виняток', error);
      return;
    }
  }
}
