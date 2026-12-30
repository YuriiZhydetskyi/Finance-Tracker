import { useMemo } from 'react';
import { useMutationState, useQuery } from '@tanstack/react-query';
import { applyShoppingChange } from '../utils/apply-shopping-change';
import type { ShoppingChange } from '../types';
import { shoppingChangeMutationKey, shoppingListQueryOptions } from './shopping-list-query';

/**
 * The shared list as this phone should show it: what the server said last, with
 * this phone's unsent changes on top. The changes are laid over at read time
 * instead of being written into the cache, so a refetch that lands in the middle
 * of a change never makes it blink, and a failed change needs no rollback.
 */
export function useShoppingList() {
  const { data, error, isPending, isError } = useQuery(shoppingListQueryOptions);
  const unsent = useMutationState({
    filters: { mutationKey: shoppingChangeMutationKey, status: 'pending' },
    select: (mutation) => mutation.state.variables as ShoppingChange,
  });
  const overview = useMemo(() => data && unsent.reduce(applyShoppingChange, data), [data, unsent]);
  return { overview, error, isPending, isError, unsentCount: unsent.length };
}
