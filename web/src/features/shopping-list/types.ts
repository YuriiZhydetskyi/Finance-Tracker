import type {
  ShoppingItemFields,
  ShoppingLink,
  ShoppingListItem,
  StoreHoursException,
  StoreOpeningHours,
  StorePreference,
} from '@finance-tracker/domain';

export type ShoppingAction = 'buy' | 'remove' | 'restore' | 'dismiss';

/** A product to tie an item to, as the search returns it. */
export type ShoppingSuggestion = {
  kind: ShoppingLink['kind'];
  id: string;
  name: string;
  brand: string | null;
  store: string | null;
  family_name: string | null;
  purchases_count: number;
  last_purchased_on: string | null;
};

export type ShoppingItemChange =
  | { type: 'add'; item: ShoppingListItem }
  | {
      type: 'edit';
      /** The item as the editor saw it: its values are what the server compares with. */
      item: ShoppingListItem;
      changes: Partial<ShoppingItemFields>;
      /** Set when the changes re-tie the item, for display until the server answers. */
      link?: ShoppingLink | null;
    }
  | {
      type: 'act';
      item: ShoppingListItem;
      action: ShoppingAction;
      receipt_id: string | null;
      at: string;
    };

export type ShoppingSettingsChange =
  | {
      type: 'save_preference';
      preference: Omit<StorePreference, 'updated_at'>;
      /** The version being replaced; null when the family had no preference. */
      expected_updated_at: string | null;
    }
  | { type: 'delete_preference'; preference: StorePreference }
  | {
      type: 'save_hours';
      store: string;
      /** Only the days that changed, so another day edited elsewhere is kept. */
      days: StoreOpeningHours[];
      cleared_weekdays: number[];
    }
  | { type: 'add_hours_exception'; exception: StoreHoursException }
  | { type: 'delete_hours_exception'; id: string };

export type ShoppingChange = ShoppingItemChange | ShoppingSettingsChange;
