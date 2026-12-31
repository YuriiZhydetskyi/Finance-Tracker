import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientWrapper } from '@/test/query-client';
import { useReceiptCardChoices } from './use-receipt-card-choices';

const { tables, from } = vi.hoisted(() => {
  const tables: Record<string, unknown[]> = {};
  return { tables, from: vi.fn() };
});
vi.mock('@/shared/lib/supabase-client', () => ({ supabase: { from } }));

beforeEach(() => {
  from.mockReset();
  from.mockImplementation((table: string) => {
    const result = Promise.resolve({ data: tables[table] ?? [], error: null });
    const builder: unknown = Object.assign(result, {
      select: () => builder,
      in: () => builder,
      eq: () => builder,
      order: () => builder,
    });
    return builder;
  });
});

const load = async () => {
  const { result } = renderHook(() => useReceiptCardChoices('r1', ['p1', 'p2']), {
    wrapper: QueryClientWrapper,
  });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result.current.data!;
};

describe('useReceiptCardChoices', () => {
  it('stops after one query when nothing in the receipt has several cards', async () => {
    tables.product_card_options = [];
    expect(await load()).toEqual({ groups: {}, shares: [] });
    expect(from).toHaveBeenCalledTimes(1);
  });

  it('puts options, the usual card and the shares together', async () => {
    const a = { id: 'c1', name: 'Nuss' };
    const b = { id: 'c2', name: 'Minze' };
    const usual = { id: 'c3', name: 'Alt' };
    Object.assign(tables, {
      product_card_options: [
        { product_id: 'p1', packaged_product_id: 'c1' },
        { product_id: 'p1', packaged_product_id: 'c2' },
      ],
      products: [{ id: 'p1', packaged_product_id: 'c3' }],
      v_item_card_shares: [
        { item_id: 'i1', packaged_product_id: 'c1', qty: 1, source: 'chosen' },
        { item_id: 'i1', packaged_product_id: 'c3', qty: 2, source: 'linked' },
      ],
      packaged_products: [a, b, usual],
    });
    expect(await load()).toEqual({
      groups: { p1: { usual_card: usual, options: [a, b] } },
      shares: [
        { item_id: 'i1', card: a, qty: 1, source: 'chosen' },
        { item_id: 'i1', card: usual, qty: 2, source: 'linked' },
      ],
    });
  });
});
