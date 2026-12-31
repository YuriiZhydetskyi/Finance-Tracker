import { useQuery } from '@tanstack/react-query';
import type { HouseholdSide } from '@finance-tracker/domain';
import { supabase } from '@/shared/lib/supabase-client';
import { householdQueryKey } from './settlement-query-keys';

export type Household = {
  emails: Partial<Record<HouseholdSide, string>>;
  /** Null counts every receipt. */
  startDate: string | null;
};

/** Which account is "his" and which is "hers", and since when to count. */
export function useHousehold() {
  return useQuery({
    queryKey: householdQueryKey,
    queryFn: async ({ signal }): Promise<Household> => {
      const [users, settings] = await Promise.all([
        supabase.from('app_users').select('email, household_side').abortSignal(signal),
        supabase.from('settlement_settings').select('start_date').abortSignal(signal),
      ]);
      if (users.error) throw users.error;
      if (settings.error) throw settings.error;
      const emails: Household['emails'] = {};
      for (const { email, household_side } of users.data) {
        if (household_side === 'his' || household_side === 'hers') emails[household_side] = email;
      }
      return { emails, startDate: settings.data[0]?.start_date ?? null };
    },
  });
}
