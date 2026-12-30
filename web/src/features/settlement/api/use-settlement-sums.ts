import { useQuery } from '@tanstack/react-query';
import type { SettlementKind, SettlementSum } from '@finance-tracker/domain';
import { supabase } from '@/shared/lib/supabase-client';
import { settlementSumsQueryKey } from './settlement-query-keys';

/** Purchases summed by month, payer and mark; the database does the splitting. */
export function useSettlementSums(startDate: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [...settlementSumsQueryKey, startDate],
    enabled,
    queryFn: async ({ signal }): Promise<SettlementSum[]> => {
      const { data, error } = await supabase
        .rpc('settlement_breakdown', startDate ? { p_date_from: startDate } : {})
        .abortSignal(signal);
      if (error) throw error;
      return data.map((row) => ({
        month: row.month,
        payer_side: row.payer_side === 'his' || row.payer_side === 'hers' ? row.payer_side : null,
        kind: row.kind as SettlementKind,
        total_eur: Number(row.total_eur),
        his_share_eur: Number(row.his_share_eur),
        items_count: Number(row.items_count),
      }));
    },
  });
}
