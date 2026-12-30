import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import type { ShoppingListOverview } from '@finance-tracker/domain';
import { applyShoppingChange } from '../utils/apply-shopping-change';
import type { ShoppingChange } from '../types';
import {
  ShoppingConflictError,
  isNetworkFailure,
  sendShoppingChange,
} from './send-shopping-change';
import { shoppingChangeMutationKey, shoppingListQueryKey } from './shopping-list-query';

const MAX_NETWORK_RETRIES = 4;

/**
 * The one way to change the list, the preferences and the hours. Changes are sent
 * one after another in the order they were made (`scope`), so "bought" and its
 * undo cannot overtake each other, and wait for the network when there is none.
 */
export function useShoppingChangeMutation() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, ShoppingChange>({
    mutationKey: shoppingChangeMutationKey,
    scope: { id: 'shopping-list' },
    mutationFn: sendShoppingChange,
    retry: (failureCount, error) => failureCount < MAX_NETWORK_RETRIES && isNetworkFailure(error),
    onSuccess: async (_result, change) => {
      // A read that started before this change was saved would bring it back undone.
      await queryClient.cancelQueries({ queryKey: shoppingListQueryKey });
      queryClient.setQueryData<ShoppingListOverview>(
        shoppingListQueryKey,
        (overview) => overview && applyShoppingChange(overview, change),
      );
    },
    onSettled: async (_result, error) => {
      // The error shows up only when the version it lost to is on the screen, so that
      // the next attempt starts from that one.
      if (error instanceof ShoppingConflictError) {
        await queryClient.invalidateQueries({ queryKey: shoppingListQueryKey });
        return;
      }
      // Only after the last change in the queue, and not awaited: the next one should
      // not wait for a read of the whole list.
      if (queryClient.isMutating({ mutationKey: shoppingChangeMutationKey }) === 1) {
        void queryClient.invalidateQueries({ queryKey: shoppingListQueryKey });
      }
    },
  });
}

export type FailedShoppingChange = { id: number; change: ShoppingChange; error: Error };

/** Changes that did not go through, oldest first. */
export function useFailedShoppingChanges(): FailedShoppingChange[] {
  return useMutationState({
    filters: { mutationKey: shoppingChangeMutationKey, status: 'error' },
    select: (mutation) => ({
      id: mutation.mutationId,
      change: mutation.state.variables as ShoppingChange,
      error: mutation.state.error!,
    }),
  });
}
