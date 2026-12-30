import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientWrapper } from '@/test/query-client';
import { useShoppingProductSearch } from './use-shopping-product-search';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/shared/lib/supabase-client', () => ({ supabase: { rpc } }));

describe('useShoppingProductSearch', () => {
  it('waits for two letters and maps the rows', async () => {
    rpc.mockReturnValue({
      abortSignal: () =>
        Promise.resolve({
          data: [
            {
              kind: 'card',
              target_id: 'c1',
              name: 'Testmilch 1 l',
              brand: 'Testmarke',
              store: null,
              family_name: 'Молоко',
              purchases_count: 3,
              last_purchased_on: '2026-06-01',
            },
          ],
          error: null,
        }),
    });
    const { result, rerender } = renderHook(({ text }) => useShoppingProductSearch(text), {
      wrapper: QueryClientWrapper,
      initialProps: { text: ' м ' },
    });
    expect(rpc).not.toHaveBeenCalled();
    rerender({ text: ' мол ' });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(rpc).toHaveBeenCalledWith('search_shopping_products', { p_query: 'мол', p_limit: 10 });
    expect(result.current.data?.[0]).toMatchObject({
      kind: 'card',
      id: 'c1',
      family_name: 'Молоко',
    });
  });
});
