import type { ShoppingListItem, ShoppingListOverview } from '@finance-tracker/domain';
import type { ShoppingChange } from '../types';

function applyAction(
  item: ShoppingListItem,
  { action, at, receipt_id }: Extract<ShoppingChange, { type: 'act' }>,
): ShoppingListItem {
  const isOpen = item.status === 'needed' || item.status === 'waiting';
  switch (action) {
    case 'buy': {
      if (item.status !== 'needed' && item.status !== 'waiting') return item;
      const suggested = item.suggested_purchase;
      return {
        ...item,
        status: 'bought',
        previous_status: item.status,
        bought_at: at,
        bought_source: 'manual',
        bought_receipt:
          suggested?.receipt_id === receipt_id
            ? { id: suggested.receipt_id, store: suggested.store, date: suggested.date }
            : null,
        suggested_purchase: null,
      };
    }
    case 'remove':
      if (item.status !== 'needed' && item.status !== 'waiting') return item;
      return { ...item, status: 'removed', previous_status: item.status };
    case 'restore':
      if (isOpen) return item;
      return {
        ...item,
        status: item.previous_status ?? 'needed',
        previous_status: null,
        bought_at: null,
        bought_source: null,
        bought_by: null,
        bought_receipt: null,
        suggested_purchase: null,
      };
    case 'dismiss':
      return { ...item, suggested_purchase: null };
  }
}

/**
 * What the overview will look like once the change is saved. Pure, and applying
 * the same change twice gives the same result: a change is laid over data that may
 * already contain it.
 */
export function applyShoppingChange(
  overview: ShoppingListOverview,
  change: ShoppingChange,
): ShoppingListOverview {
  const replaceItem = (id: string, update: (item: ShoppingListItem) => ShoppingListItem) => ({
    ...overview,
    items: overview.items.map((item) => (item.id === id ? update(item) : item)),
  });

  switch (change.type) {
    case 'add':
      return overview.items.some((item) => item.id === change.item.id)
        ? overview
        : { ...overview, items: [change.item, ...overview.items] };
    case 'edit':
      return replaceItem(change.item.id, (item) => {
        const edited = { ...item, ...change.changes };
        // Needed after all: earlier purchases no longer say anything about it.
        if (item.status === 'waiting' && edited.status === 'needed') {
          edited.suggested_purchase = null;
        }
        if (change.link === undefined) return edited;
        // Prices and suggestions of the previous product; the server sends the new ones.
        const family_id = edited.product_family_id;
        return {
          ...edited,
          link: change.link,
          family_id,
          family_name: family_id === null ? null : (change.link?.name ?? null),
          prices: [],
          suggested_purchase: null,
        };
      });
    case 'act': {
      // A removed item is not in the overview; undoing the removal brings it back.
      const isListed = overview.items.some((item) => item.id === change.item.id);
      if (!isListed && change.action === 'restore') {
        const restored = { ...applyAction(change.item, change), suggested_purchase: null };
        return { ...overview, items: [restored, ...overview.items] };
      }
      return replaceItem(change.item.id, (item) => applyAction(item, change));
    }
    case 'save_preference': {
      const { product_family_id } = change.preference;
      const known = overview.preferences.find(
        (entry) => entry.product_family_id === product_family_id,
      );
      const saved = {
        ...change.preference,
        updated_at: known?.updated_at ?? change.expected_updated_at ?? '',
      };
      return {
        ...overview,
        preferences: known
          ? overview.preferences.map((entry) => (entry === known ? saved : entry))
          : [...overview.preferences, saved],
      };
    }
    case 'delete_preference':
      return {
        ...overview,
        preferences: overview.preferences.filter(
          (entry) => entry.product_family_id !== change.preference.product_family_id,
        ),
      };
    case 'save_hours': {
      const replaced = new Set([
        ...change.days.map((day) => day.weekday),
        ...change.cleared_weekdays,
      ]);
      return {
        ...overview,
        opening_hours: [
          ...overview.opening_hours.filter(
            (day) => day.store !== change.store || !replaced.has(day.weekday),
          ),
          ...change.days,
        ],
      };
    }
    case 'add_hours_exception':
      return overview.hours_exceptions.some((entry) => entry.id === change.exception.id)
        ? overview
        : {
            ...overview,
            hours_exceptions: [...overview.hours_exceptions, change.exception].sort((a, b) =>
              a.date.localeCompare(b.date),
            ),
          };
    case 'delete_hours_exception':
      return {
        ...overview,
        hours_exceptions: overview.hours_exceptions.filter((entry) => entry.id !== change.id),
      };
  }
}
