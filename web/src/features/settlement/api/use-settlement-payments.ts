import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { makeSettlementPayment, type SettlementPaymentInput } from '@finance-tracker/domain';
import { supabase } from '@/shared/lib/supabase-client';
import { wrapError } from '@/shared/utils/wrap-error';
import { settlementPaymentsQueryKey } from './settlement-query-keys';

export type SettlementPaymentRow = {
  id: string;
  date: string;
  paid_by: string;
  paid_to: string;
  amount_eur: number;
  note: string | null;
};

/** Money the two handed back to each other, newest first. */
export function useSettlementPayments(startDate: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [...settlementPaymentsQueryKey, startDate],
    enabled,
    queryFn: async ({ signal }): Promise<SettlementPaymentRow[]> => {
      let query = supabase
        .from('settlement_payments')
        .select('id, date, paid_by, paid_to, amount_eur, note')
        .order('date', { ascending: false })
        .order('created_at', { ascending: false });
      if (startDate) query = query.gte('date', startDate);
      const { data, error } = await query.abortSignal(signal);
      if (error) throw error;
      return data.map((row) => ({ ...row, amount_eur: Number(row.amount_eur) }));
    },
  });
}

export function useAddSettlementPaymentMutation() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, SettlementPaymentInput>({
    mutationFn: async (input) => {
      const { error } = await supabase
        .from('settlement_payments')
        .insert(makeSettlementPayment(input));
      if (error) throw wrapError('Не вдалося записати повернення', error);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: settlementPaymentsQueryKey }),
  });
}

export function useDeleteSettlementPaymentMutation() {
  const queryClient = useQueryClient();

  return useMutation<void, Error, { id: string }>({
    mutationFn: async ({ id }) => {
      const { error } = await supabase.from('settlement_payments').delete().eq('id', id);
      if (error) throw wrapError('Не вдалося видалити повернення', error);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: settlementPaymentsQueryKey }),
  });
}
