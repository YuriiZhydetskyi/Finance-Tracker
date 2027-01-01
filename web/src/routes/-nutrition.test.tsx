import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { routeTree } from '@/routeTree.gen';
import { formatMoney } from '@/shared/utils/format-money';
import { PRELOAD_ROUTE_TIMEOUT_MS, preloadRoute } from '@/test/preload-route';
import { withAbortSignal } from '@/test/with-abort-signal';

type RpcResult = { data: unknown; error: { message: string; code: string } | null };
const rpcMock = vi.fn<(name: string, args?: Record<string, unknown>) => RpcResult>();

vi.mock('@/shared/lib/supabase-client', () => ({
  supabase: {
    rpc: (name: string, args?: Record<string, unknown>) =>
      withAbortSignal(Promise.resolve(rpcMock(name, args))),
  },
}));
vi.mock('@/features/auth', () => ({
  Header: () => null,
  RequireAuth: ({ children }: { children: React.ReactNode }) => children,
}));

const spaced = (text: string) => text.replaceAll(/\s+/g, ' ').trim();
const number = (value: number) => spaced(new Intl.NumberFormat('uk-UA').format(value));
const eur = (value: number) => spaced(formatMoney(value));

const sums = (values: Record<string, [number | null, number]>) =>
  Object.fromEntries(
    Object.entries(values).map(([key, [total, known_eur]]) => [key, { total, known_eur }]),
  );
const spending = (parts: [number, number, number, number, number]) => ({
  eur: parts[0],
  counted_eur: parts[1],
  no_card_eur: parts[2],
  no_nutrition_eur: parts[3],
  no_amount_eur: parts[4],
});

const totalNutrients = sums({
  energy_kcal: [18000, 40],
  protein_g: [1200, 30],
  fat_g: [800, 40],
  carbohydrate_g: [2000, 40],
  sugars_g: [500, 40],
  salt_g: [45, 20],
});

const summary = {
  totals: {
    ...spending([100, 40, 35, 5, 20]),
    nutrients: totalNutrients,
    first_date: '2026-12-01',
    last_date: '2026-12-09',
  },
  months: [{ ...spending([100, 40, 35, 5, 20]), nutrients: totalNutrients, month: '2026-12' }],
  categories: [
    {
      ...spending([20, 10, 10, 0, 0]),
      nutrients: sums({ energy_kcal: [6000, 10], sugars_g: [50, 10] }),
      category: 'Молочка',
    },
    {
      ...spending([40, 30, 10, 0, 0]),
      nutrients: sums({ energy_kcal: [12000, 30], sugars_g: [450, 30] }),
      category: 'Солодке',
    },
  ],
  cards: [
    {
      card_id: 'MILK',
      name: 'Молоко 1 л',
      brand: null,
      basis: 'per_100_ml',
      amount: 9000,
      eur: 10,
      nutrients: sums({ energy_kcal: [6000, 10], sugars_g: [50, 10] }),
    },
    {
      card_id: 'BAR',
      name: 'Батончик',
      brand: null,
      basis: 'per_100_g',
      amount: 800,
      eur: 30,
      nutrients: sums({ energy_kcal: [12000, 30], sugars_g: [450, 30] }),
    },
  ],
};

function choosePeriod(preferences: Record<string, unknown>) {
  window.localStorage.setItem('finance-tracker.stats-preferences.v1', JSON.stringify(preferences));
}

function openNutrition(url = '/nutrition') {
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
  return { router };
}

const cellsOf = (table: string, row: string) =>
  within(
    within(screen.getByRole('table', { name: table })).getByRole('row', {
      name: new RegExp(`^${row}`),
    }),
  )
    .getAllByRole('cell')
    .map((cell) => spaced(cell.textContent ?? ''));

const topItems = () =>
  within(screen.getByRole('list', { name: 'Топ товарів' }))
    .getAllByRole('listitem')
    .map((item) => spaced(item.textContent ?? ''));

beforeAll(() => preloadRoute('/nutrition'), PRELOAD_ROUTE_TIMEOUT_MS);

describe('/nutrition', () => {
  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    vi.clearAllMocks();
    window.localStorage.clear();
    choosePeriod({
      period: 'custom',
      customRange: { dateFrom: '2026-12-01', dateTo: '2026-12-10' },
    });
    rpcMock.mockReturnValue({ data: summary, error: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it('says how much of the spending the figures stand on and why the rest is missing', async () => {
    openNutrition();

    const coverage = await screen.findByRole('region', { name: 'Повнота даних' });
    expect(spaced(coverage.textContent ?? '')).toContain('Пораховано 40% витрат на продукти');
    expect(
      within(coverage)
        .getAllByRole('listitem')
        .map((item) => spaced(item.textContent ?? '')),
    ).toEqual([
      `Пораховано${eur(40)}`,
      `Немає картки${eur(35)}`,
      `На картці немає харчової цінності${eur(5)}`,
      `Невідома кількість: штуки, немає ваги або інша одиниця${eur(20)}`,
    ]);
    expect(rpcMock).toHaveBeenCalledWith('nutrition_summary', {
      p_date_from: '2026-12-01',
      p_date_to: '2026-12-10',
    });
  });

  it('shows a daily average beside the total of the period', async () => {
    openNutrition();

    const figures = await screen.findByRole('region', { name: 'Харчова цінність' });
    expect(spaced(figures.textContent ?? '')).toContain('днів у періоді: 10');
    expect(cellsOf('Усі показники', 'Калорії')).toEqual([
      `${number(1800)} ккал`,
      `${number(18000)} ккал`,
      '40%',
    ]);
    expect(cellsOf('Усі показники', 'Білки')).toEqual(['120 г', '1,2 кг', '30%']);
    expect(cellsOf('Усі показники', 'Сіль')).toEqual(['4,5 г', '45 г', '20%']);
    // Nothing states fibre: unknown, never zero.
    expect(cellsOf('Усі показники', 'Клітковина')).toEqual(['—', '—', '0%']);
  });

  it('breaks one nutrient down and remembers which in the address', async () => {
    const user = userEvent.setup();
    const { router } = openNutrition();
    await screen.findByRole('region', { name: 'Звідки це' });

    expect(cellsOf('По місяцях', 'грудень')).toEqual([
      'грудень 2026 р.',
      `${number(1800)} ккал`,
      '40%',
    ]);
    expect(topItems()).toEqual([
      `Батончиккуплено 800 г${number(12000)} ккал67%`,
      `Молоко 1 лкуплено 9 л${number(6000)} ккал33%`,
    ]);
    expect(screen.getByRole('link', { name: 'Батончик' })).toHaveAttribute(
      'href',
      '/packaged-products/BAR',
    );

    await user.selectOptions(screen.getByRole('combobox', { name: 'Показник' }), 'sugars_g');

    await waitFor(() => expect(router.state.location.search).toEqual({ nutrient: 'sugars_g' }));
    expect(cellsOf('По категоріях', 'Солодке')).toEqual(['Солодке', '450 г', '75%']);
    expect(topItems()[0]).toBe('Батончиккуплено 800 г450 г90%');
  });

  it('asks for one person’s part', async () => {
    const user = userEvent.setup();
    const { router } = openNutrition();
    await screen.findByRole('region', { name: 'Повнота даних' });

    await user.click(screen.getByRole('button', { name: 'Вона' }));

    await waitFor(() =>
      expect(rpcMock).toHaveBeenLastCalledWith('nutrition_summary', {
        p_date_from: '2026-12-01',
        p_date_to: '2026-12-10',
        p_side: 'hers',
      }),
    );
    expect(router.state.location.search).toEqual({ who: 'hers' });
    expect(screen.getByRole('button', { name: 'Вона' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Разом' }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it('says so when nothing was bought', async () => {
    rpcMock.mockReturnValue({
      data: {
        totals: { ...spending([0, 0, 0, 0, 0]), nutrients: {}, first_date: null, last_date: null },
        months: [],
        categories: [],
        cards: [],
      },
      error: null,
    });
    openNutrition();

    expect(await screen.findByText('За цей період покупок продуктів немає.')).toBeInTheDocument();
  });

  it('waits for both ends of a custom period', async () => {
    choosePeriod({ period: 'custom' });
    openNutrition();

    expect(await screen.findByText('Вкажіть початок і кінець свого періоду.')).toBeInTheDocument();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it('shows why it could not load', async () => {
    rpcMock.mockReturnValue({ data: null, error: { message: 'boom', code: 'XX000' } });
    openNutrition();

    expect(await screen.findByRole('alert')).toHaveTextContent('Не вдалося завантажити: boom');
  });
});
