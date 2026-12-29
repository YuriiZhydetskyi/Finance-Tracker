// «Сфотографувати»: products whose label the agent could not find on the web (ADR-0037).

import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase-client';
import { wrapError } from '@/shared/utils/wrap-error';
import type { PhotoRequestRow } from '../types';
import { packagingCandidatesQueryKey } from './packaged-products-query-keys';

// Under the queue's key: a new card or «Без упаковки» closes the request in the database.
export const photoRequestsQueryKey = [...packagingCandidatesQueryKey, 'photo-requests'] as const;

export function photoRequestsQueryOptions() {
  return queryOptions({
    queryKey: photoRequestsQueryKey,
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<PhotoRequestRow[]> => {
      const { data, error } = await supabase
        .from('photo_requests')
        .select('id, reason, requested_shots, created_at, products(name, store)')
        .eq('status', 'open')
        .order('created_at')
        .abortSignal(signal);
      if (error) throw wrapError('Не вдалося прочитати, що сфотографувати', error);
      return data.map(({ products, ...request }) => ({
        ...request,
        product_name: products.name,
        store: products.store,
      }));
    },
  });
}

export function usePhotoRequests() {
  return useQuery(photoRequestsQueryOptions());
}

export function useDismissPhotoRequestMutation() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      const { error } = await supabase.rpc('dismiss_photo_request', { p_id: id });
      if (error) throw wrapError('Не вдалося прибрати прохання', error);
    },
    // Also after a failure: the request may be closed already, and then the row must go.
    onSettled: () => queryClient.invalidateQueries({ queryKey: photoRequestsQueryKey }),
  });
}
