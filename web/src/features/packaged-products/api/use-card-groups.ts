import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase-client';
import { wrapError } from '@/shared/utils/wrap-error';
import {
  packagedProductGroupsQueryKey,
  packagedProductsQueryKey,
  packagingCandidatesQueryKey,
  receiptCardChoicesQueryKey,
} from './packaged-products-query-keys';

/** Store products for which this card is one of several possible ones (ADR-0041). */
export function useCardGroups(cardId: string) {
  return useQuery({
    queryKey: packagedProductGroupsQueryKey(cardId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('product_card_options')
        .select('id, products(name, store)')
        .eq('packaged_product_id', cardId)
        .order('id');
      if (error) throw error;
      return data;
    },
  });
}

/** Takes the card out of a group; what was chosen as this card counts as not chosen again. */
export function useRemoveCardFromGroupMutation() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, number>({
    mutationFn: async (optionId) => {
      const { error } = await supabase.from('product_card_options').delete().eq('id', optionId);
      if (error) throw wrapError('Не вдалося прибрати варіант', error);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: packagedProductsQueryKey });
      void queryClient.invalidateQueries({ queryKey: packagingCandidatesQueryKey });
      void queryClient.invalidateQueries({ queryKey: receiptCardChoicesQueryKey });
    },
  });
}
