import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientWrapper } from '@/test/query-client';
import { withAbortSignal } from '@/test/with-abort-signal';
import { useDismissPhotoRequestMutation, usePhotoRequests } from './use-photo-requests';

const calls = vi.hoisted(() => ({
  eq: vi.fn<(column: string, value: unknown) => void>(),
  rpc: vi.fn<(name: string, args: unknown) => Promise<{ error: { message: string } | null }>>(),
  result: vi.fn<() => Promise<{ data: unknown; error: { message: string } | null }>>(),
}));
vi.mock('@/shared/lib/supabase-client', () => {
  const chain = {
    select: () => chain,
    eq: (column: string, value: unknown) => {
      calls.eq(column, value);
      return chain;
    },
    order: () => withAbortSignal(calls.result()),
  };
  return {
    supabase: {
      rpc: calls.rpc,
      from: (table: string) => (table === 'photo_requests' ? chain : undefined),
    },
  };
});

beforeEach(() => {
  calls.eq.mockReset();
  calls.rpc.mockReset();
  calls.result.mockReset();
});

describe('photo requests', () => {
  it('reads the open ones with the name and store of the product', async () => {
    const row = { id: 'r1', reason: 'x', requested_shots: ['front'], created_at: '2026-12-29' };
    calls.result.mockResolvedValue({
      data: [{ ...row, products: { name: 'Tee', store: 'Shop A' } }],
      error: null,
    });
    const { result } = renderHook(() => usePhotoRequests(), { wrapper: QueryClientWrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(calls.eq).toHaveBeenCalledWith('status', 'open');
    expect(result.current.data).toEqual([{ ...row, product_name: 'Tee', store: 'Shop A' }]);
  });

  it('dismisses through the RPC and reports a refusal', async () => {
    calls.rpc.mockResolvedValue({ error: { message: 'Photo request is not open' } });
    const { result } = renderHook(() => useDismissPhotoRequestMutation(), {
      wrapper: QueryClientWrapper,
    });
    result.current.mutate('r1');
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(calls.rpc).toHaveBeenCalledWith('dismiss_photo_request', { p_id: 'r1' });
  });
});
