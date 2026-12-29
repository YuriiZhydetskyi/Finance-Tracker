import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase-client';
import type { ShoppingSuggestion } from '../types';

export const MIN_SEARCH_LENGTH = 2;

/** Families, cards and store products already bought that match the typed words. */
export function useShoppingProductSearch(text: string) {
  const query = text.trim();
  return useQuery({
    queryKey: ['shopping-product-search', query] as const,
    enabled: query.length >= MIN_SEARCH_LENGTH,
    queryFn: async ({ signal }): Promise<ShoppingSuggestion[]> => {
      const { data, error } = await supabase
        .rpc('search_shopping_products', { p_query: query, p_limit: 10 })
        .abortSignal(signal);
      if (error) throw error;
      return data.map((row) => ({
        kind: row.kind as ShoppingSuggestion['kind'],
        id: row.target_id,
        name: row.name,
        brand: row.brand,
        store: row.store,
        family_name: row.family_name,
        purchases_count: row.purchases_count,
        last_purchased_on: row.last_purchased_on,
      }));
    },
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
}
