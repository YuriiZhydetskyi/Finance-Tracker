import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  parseNutritionSummary,
  type HouseholdSide,
  type NutritionSummary,
} from '@finance-tracker/domain';
import { statsQueryKey, type StatsDateRange } from '@/features/stats';
import { supabase } from '@/shared/lib/supabase-client';

// Under the stats key, so whatever changes a receipt refreshes these sums too.
export const nutritionSummaryQueryKey = [...statsQueryKey, 'nutrition'] as const;

/** Nutrition of what was bought; the database sums it card by card (ADR-0042). */
export function useNutritionSummary(range: StatsDateRange | null, side: HouseholdSide | null) {
  return useQuery({
    queryKey: [...nutritionSummaryQueryKey, range, side],
    enabled: range !== null,
    placeholderData: keepPreviousData,
    // Linking a card or choosing a flavour happens on other pages.
    staleTime: 0,
    queryFn: async ({ signal }): Promise<NutritionSummary> => {
      const { data, error } = await supabase
        .rpc('nutrition_summary', {
          ...(range?.dateFrom ? { p_date_from: range.dateFrom } : {}),
          ...(range?.dateTo ? { p_date_to: range.dateTo } : {}),
          ...(side ? { p_side: side } : {}),
        })
        .abortSignal(signal);
      if (error) throw error;
      return parseNutritionSummary(data);
    },
  });
}
