import { statsQueryKey } from '@/features/stats/api/use-stats';

// Sums and purchases are computed from receipts, so they sit under the stats prefix:
// every receipt save, delete or payer correction invalidates them with it.
export const settlementSumsQueryKey = [...statsQueryKey, 'settlement-sums'] as const;
export const personalPurchasesQueryKey = [...statsQueryKey, 'settlement-purchases'] as const;

export const householdQueryKey = ['settlement', 'household'] as const;
export const settlementPaymentsQueryKey = ['settlement', 'payments'] as const;
