import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { summarizeCategoryDetails, type StatsDetailItem } from '@/features/stats/category-details';
import type { StatsDateRange, StatsFilters } from '@/features/stats';
import type * as CategoriesFeature from '@/features/categories';
import { routeTree } from '@/routeTree.gen';
import { PRELOAD_ROUTE_TIMEOUT_MS, preloadRoute } from '@/test/preload-route';
import { withAbortSignal } from '@/test/with-abort-signal';

type RpcResult = { data: Record<string, unknown>[]; error: null };
const rpcMock = vi.fn<(name: string, args?: Record<string, unknown>) => Promise<RpcResult>>();
const detailMock = vi.fn();
const categories = [
  { name: 'Овочі/фрукти', group_name: 'Продукти' },
  { name: 'Молочка', group_name: 'Продукти' },
];
function detailItem(
  id: string,
  receipt_id: string,
  category: string,
  product_family_id: string | null,
  familyName: string | null,
  date: string,
  store: string,
): StatsDetailItem {
  return {
    id,
    receipt_id,
    total_eur: 10,
    category,
    product_name: familyName ?? `Товар ${id}`,
    product_family_id,
    family: familyName ? { name_uk: familyName } : null,
    receipt: { date, store },
  };
}
const detailItems: StatsDetailItem[] = [
  detailItem('a', 'r1', 'Овочі/фрукти', 'tomato', 'Помідори', '2026-08-01', 'Lidl'),
  detailItem('b', 'r2', 'Овочі/фрукти', 'tomato', 'Помідори', '2026-08-02', 'REWE'),
  detailItem('c', 'r2', 'Овочі/фрукти', 'cucumber', 'Огірки', '2026-08-02', 'REWE'),
  detailItem('d', 'r1', 'Молочка', null, null, '2026-08-01', 'Lidl'),
];

vi.mock('@/features/categories', async (importOriginal) => ({
  ...(await importOriginal<typeof CategoriesFeature>()),
  useCategories: () => ({
    data: categories,
    isSuccess: true,
    isError: false,
    isLoading: false,
    error: null,
  }),
}));
vi.mock('@/features/stats/api/use-category-details', () => ({
  useCategoryDetails: (range: StatsDateRange, filters: StatsFilters, enabled: boolean) => {
    detailMock(range, filters, enabled);
    return {
      isError: false,
      error: null,
      data: enabled
        ? summarizeCategoryDetails(
            detailItems.filter(
              (item) =>
                (!filters.categories || filters.categories.includes(item.category)) &&
                (!filters.stores || filters.stores.includes(item.receipt.store)),
            ),
          )
        : undefined,
    };
  },
}));

vi.mock('@/shared/lib/supabase-client', () => ({
  supabase: {
    rpc: (name: string, args?: Record<string, unknown>) => withAbortSignal(rpcMock(name, args)),
  },
}));
vi.mock('@/features/auth', () => ({
  Header: () => null,
  RequireAuth: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('react-chartjs-2', () => ({ Bar: () => null, Pie: () => null }));
vi.mock('@/features/product-corrections', () => ({
  PurchaseCorrectionDialog: ({ itemId }: { itemId: string }) => (
    <div role="dialog">Редагування {itemId}</div>
  ),
}));

function openStats(url = '/stats') {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeAll(() => preloadRoute('/stats'), PRELOAD_ROUTE_TIMEOUT_MS);

describe('saved statistics filters on page load', () => {
  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    window.localStorage.clear();
    rpcMock.mockReset();
    detailMock.mockClear();
    rpcMock.mockImplementation((name: string) =>
      name === 'stats_filter_options'
        ? new Promise(() => {
            /* Keep the filter options pending during restoration. */
          })
        : Promise.resolve({ data: [], error: null }),
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it('uses the saved range and selections for every initial chart request', async () => {
    window.localStorage.setItem(
      'finance-tracker.stats-preferences.v1',
      JSON.stringify({
        period: 'custom',
        customRange: { dateFrom: '2026-08-01', dateTo: '2026-08-31' },
        categories: ['Хліб'],
        stores: [],
      }),
    );
    openStats();
    await waitFor(() => expect(rpcMock).toHaveBeenCalledWith('stats_by_month', expect.anything()));
    const calls = rpcMock.mock.calls.filter(([name]) => name !== 'stats_filter_options');
    expect(new Set(calls.map(([name]) => name)).size).toBe(6);
    for (const [, args] of calls) {
      expect(args).toMatchObject({
        p_date_from: '2026-08-01',
        p_date_to: '2026-08-31',
        p_categories: ['Хліб'],
        p_stores: [],
      });
    }
  });

  it('does not fetch charts for an incomplete saved custom period', async () => {
    window.localStorage.setItem(
      'finance-tracker.stats-preferences.v1',
      JSON.stringify({
        period: 'custom',
        customRange: { dateFrom: '2026-08-01', dateTo: '' },
      }),
    );
    openStats();
    expect(await screen.findByLabelText('З дати')).toHaveValue('2026-08-01');
    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual(['stats_filter_options']);
  });

  it('opens a group, drills into families, and restores the group with browser Back', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      'finance-tracker.stats-preferences.v1',
      JSON.stringify({
        period: 'custom',
        customRange: { dateFrom: '2026-08-01', dateTo: '2026-08-31' },
      }),
    );
    rpcMock.mockImplementation((name) =>
      Promise.resolve({
        data:
          name === 'stats_filter_options'
            ? [{ categories: ['Овочі/фрукти', 'Молочка'], stores: ['Lidl', 'REWE'] }]
            : name === 'stats_by_category'
              ? [
                  { category: 'Овочі/фрукти', total_eur: 30, items_count: 3 },
                  { category: 'Молочка', total_eur: 10, items_count: 1 },
                ]
              : [],
        error: null,
      }),
    );
    const router = openStats();
    await user.click(await screen.findByRole('button', { name: 'Продукти →' }));
    expect(await screen.findByRole('heading', { name: 'Продукти' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: 'Сімейство' })).getByText('50%'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Без визначеного сімейства →' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Овочі/фрукти →' }));
    expect(await screen.findByRole('heading', { name: 'Овочі/фрукти' })).toBeInTheDocument();
    const familyTable = screen.getByRole('table', { name: 'Сімейство' });
    expect(within(familyTable).getByText('66,7%')).toBeInTheDocument();
    expect(within(familyTable).queryByText('Без визначеного сімейства')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: 'Магазин' })).getByText('REWE'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: 'Товар' })).getByRole('button', {
        name: 'Помідори →',
      }),
    ).toBeInTheDocument();
    expect(detailMock).toHaveBeenLastCalledWith(
      { dateFrom: '2026-08-01', dateTo: '2026-08-31' },
      { categories: ['Овочі/фрукти'] },
      true,
    );
    act(() => {
      router.history.back();
    });
    expect(await screen.findByRole('heading', { name: 'Продукти' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Уся статистика' }));
    expect(await screen.findByRole('heading', { name: 'По групах категорій' })).toBeInTheDocument();
    expect(screen.getByLabelText('З дати')).toHaveValue('2026-08-01');
  });

  it('opens a direct category URL and preserves saved store and category restrictions', async () => {
    window.localStorage.setItem(
      'finance-tracker.stats-preferences.v1',
      JSON.stringify({ period: 'all-time', categories: ['Молочка'], stores: ['Lidl'] }),
    );
    openStats(`/stats?category=${encodeURIComponent('Овочі/фрукти')}`);
    expect(await screen.findByText('За вибраними фільтрами покупок немає.')).toBeInTheDocument();
    expect(detailMock).toHaveBeenLastCalledWith({}, { categories: [], stores: ['Lidl'] }, true);
    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual(['stats_filter_options']);
  });

  it('opens family purchases across stores, supports correction, and retains family in browser history', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      'finance-tracker.stats-preferences.v1',
      JSON.stringify({ period: 'all-time' }),
    );
    const router = openStats('/stats?group=Продукти&family=tomato');
    expect(await screen.findByRole('heading', { name: 'Помідори' })).toBeInTheDocument();
    const list = screen.getByRole('list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByText(/REWE ·/)).toBeInTheDocument();
    expect(within(list).getByText(/Lidl ·/)).toBeInTheDocument();
    expect(within(list).getAllByRole('link', { name: 'Відкрити чек' })[0]).toHaveAttribute(
      'href',
      '/edit/r2',
    );
    await user.click(within(list).getAllByRole('button', { name: 'Виправити товар' })[0]!);
    expect(screen.getByRole('dialog')).toHaveTextContent('Редагування b');
    await user.click(screen.getByText('Варіанти товару'));
    await user.click(screen.getByRole('button', { name: 'Без уточнення варіанта →' }));
    expect(
      await screen.findByRole('heading', { name: 'Без уточнення варіанта' }),
    ).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({
      family: 'tomato',
      variant: 'unspecified',
    });
    act(() => router.history.back());
    expect(await screen.findByRole('heading', { name: 'Помідори' })).toBeInTheDocument();
  });

  it('opens unclassified purchase history without silently excluding it', async () => {
    window.localStorage.setItem(
      'finance-tracker.stats-preferences.v1',
      JSON.stringify({ period: 'all-time' }),
    );
    openStats('/stats?group=Продукти&family=unclassified');
    expect(
      await screen.findByRole('heading', { name: 'Без визначеного сімейства' }),
    ).toBeInTheDocument();
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(1);
    expect(within(screen.getByRole('list')).getByText('Товар d')).toBeInTheDocument();
  });
});
