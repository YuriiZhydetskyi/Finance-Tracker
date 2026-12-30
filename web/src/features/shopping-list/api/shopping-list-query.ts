import { queryOptions } from '@tanstack/react-query';
import { ShoppingListOverviewSchema, type ShoppingListOverview } from '@finance-tracker/domain';
import { supabase } from '@/shared/lib/supabase-client';

export const shoppingListQueryKey = ['shopping-list'] as const;
export const shoppingChangeMutationKey = ['shopping-list', 'change'] as const;

export const shoppingListQueryOptions = queryOptions({
  queryKey: shoppingListQueryKey,
  queryFn: async ({ signal }): Promise<ShoppingListOverview> => {
    const { data, error } = await supabase.rpc('shopping_list_overview').abortSignal(signal);
    if (error) throw error;
    return ShoppingListOverviewSchema.parse(data);
  },
  // Two people shop from this list: read it again whenever the phone is picked up,
  // and once a minute while it is on screen (the interval stops in the background).
  staleTime: 15_000,
  refetchOnMount: 'always',
  refetchOnWindowFocus: 'always',
  refetchInterval: 60_000,
});
