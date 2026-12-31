import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase-client';
import { personalPurchasesQueryKey } from './settlement-query-keys';

export type PersonalPurchase = {
  id: string;
  receipt_id: string;
  product_name: string;
  total_eur: number;
  consumed_by: string;
  date: string;
  store: string;
  paid_by: string;
};

async function fetchPage(
  startDate: string | null,
  afterId: string | undefined,
  signal: AbortSignal,
) {
  let query = supabase
    .from('items')
    .select(
      'id, receipt_id, product_name, total_eur, consumed_by, receipt:receipts!inner(date, store, paid_by)',
    )
    .neq('consumed_by', 'shared')
    .order('id')
    .limit(500);
  if (afterId) query = query.gt('id', afterId);
  if (startDate) query = query.gte('receipt.date', startDate);
  const { data, error } = await query.abortSignal(signal);
  if (error) throw error;
  return data;
}

/** Every line not marked as bought for both, newest first. */
export function usePersonalPurchases(startDate: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [...personalPurchasesQueryKey, startDate],
    enabled,
    queryFn: async ({ signal }): Promise<PersonalPurchase[]> => {
      const purchases: PersonalPurchase[] = [];
      let afterId: string | undefined;
      // Keyset pages also cope with a server row cap smaller than the page asked for.
      for (;;) {
        const page = await fetchPage(startDate, afterId, signal);
        if (page.length === 0) break;
        for (const { receipt, total_eur, ...item } of page) {
          purchases.push({ ...item, ...receipt, total_eur: Number(total_eur) });
        }
        afterId = page.at(-1)?.id;
      }
      return purchases.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    },
  });
}
