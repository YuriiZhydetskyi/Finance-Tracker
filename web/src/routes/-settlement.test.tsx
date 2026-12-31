import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { invalidateReceiptDerivedQueries } from '@/features/receipts/api/invalidate-receipt-derived-queries';
import { routeTree } from '@/routeTree.gen';
import { formatMoney } from '@/shared/utils/format-money';
import { PRELOAD_ROUTE_TIMEOUT_MS, preloadRoute } from '@/test/preload-route';
import { withAbortSignal } from '@/test/with-abort-signal';
import { formatDate } from '@/shared/utils/format-date';

// How an amount reads on screen; the currency sign depends on the runtime's locale data.
const eur = (value: number) => formatMoney(value).replaceAll(/\s/g, ' ');

const HIM = 'him@example.com';
const HER = 'her@example.com';

type FakeDb = {
  tables: Record<string, Record<string, unknown>[]>;
  sums: Record<string, unknown>[];
};

const mocks = vi.hoisted(() => {
  const db: FakeDb = { tables: {}, sums: [] };
  return {
    ...db,
    rpc: vi.fn<(name: string, args?: Record<string, unknown>) => void>(),
    fromDate: vi.fn<(table: string, column: string, value: string) => void>(),
    insert: vi.fn<(row: Record<string, unknown>) => void>(),
    remove: vi.fn<(id: string) => void>(),
  };
});

vi.mock('@/shared/lib/supabase-client', () => {
  function from(table: string) {
    let paged = false;
    const builder = {
      select: () => builder,
      neq: () => builder,
      order: () => builder,
      limit: () => builder,
      abortSignal: () => builder,
      gte: (column: string, value: string) => {
        mocks.fromDate(table, column, value);
        return builder;
      },
      gt: () => {
        paged = true;
        return builder;
      },
      insert: (row: Record<string, unknown>) => {
        mocks.insert(row);
        mocks.tables[table] = [row, ...(mocks.tables[table] ?? [])];
        return Promise.resolve({ error: null });
      },
      delete: () => ({
        eq: (_column: string, id: string) => {
          mocks.remove(id);
          mocks.tables[table] = (mocks.tables[table] ?? []).filter((row) => row.id !== id);
          return Promise.resolve({ error: null });
        },
      }),
      then: (resolve: (result: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve({ data: paged ? [] : (mocks.tables[table] ?? []), error: null }).then(
          resolve,
          reject,
        ),
    };
    return builder;
  }
  return {
    supabase: {
      from,
      rpc: (name: string, args?: Record<string, unknown>) => {
        mocks.rpc(name, args);
        return withAbortSignal(Promise.resolve({ data: mocks.sums, error: null }));
      },
    },
  };
});
vi.mock('@/features/auth', () => ({
  Header: () => null,
  RequireAuth: ({ children }: { children: React.ReactNode }) => children,
}));

const sum = (
  month: string,
  payer_side: string | null,
  kind: string,
  total_eur: number,
  his_share_eur: number,
) => ({ month, payer_side, kind, total_eur, his_share_eur, items_count: 1 });

function seed() {
  mocks.tables = {
    app_users: [
      { email: HIM, household_side: 'his' },
      { email: HER, household_side: 'hers' },
    ],
    settlement_settings: [{ start_date: '2026-05-01' }],
    settlement_payments: [
      {
        id: 'P1',
        date: '2026-06-05',
        paid_by: HER,
        paid_to: HIM,
        amount_eur: 20,
        note: 'за червень',
      },
    ],
    items: [
      {
        id: 'I1',
        receipt_id: 'R1',
        product_name: 'Крем',
        total_eur: 10,
        consumed_by: 'hers',
        receipt: { date: '2026-05-10', store: 'dm', paid_by: HIM },
      },
      {
        id: 'I2',
        receipt_id: 'R2',
        product_name: 'Абонемент',
        total_eur: 30,
        consumed_by: 'his',
        receipt: { date: '2026-06-03', store: 'FitX', paid_by: HIM },
      },
    ],
  };
  // May: she owes 50 + 10, he owes 15. June: she owes 10.
  mocks.sums = [
    sum('2026-05', 'his', 'shared', 100, 50),
    sum('2026-05', 'his', 'hers', 10, 0),
    sum('2026-05', 'hers', 'shared', 30, 15),
    sum('2026-06', 'his', 'shared', 20, 10),
    sum('2026-06', 'his', 'his', 30, 30),
  ];
}

function openSettlement(url = '/settlement') {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, client };
}

const balanceNow = () => within(screen.getByRole('region', { name: 'Борг зараз' }));
const tableRow = (label: string) =>
  within(screen.getByRole('row', { name: new RegExp(`^${label}`) }))
    .getAllByRole('cell')
    .map((cell) => cell.textContent?.replaceAll(/\s/g, ' '));

beforeAll(() => preloadRoute('/settlement'), PRELOAD_ROUTE_TIMEOUT_MS);

describe('/settlement', () => {
  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    vi.clearAllMocks();
    seed();
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows who owes whom since the start date, for the newest month and overall', async () => {
    openSettlement();

    expect(await screen.findByRole('region', { name: 'Борг зараз' })).toBeInTheDocument();
    expect(balanceNow().getByText(`Вона винна йому ${eur(35)}`)).toBeInTheDocument();
    expect(
      screen.getByText(`Суми в EUR, рахуємо з ${formatDate('2026-05-01')}`),
    ).toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledWith('settlement_breakdown', { p_date_from: '2026-05-01' });
    expect(mocks.fromDate).toHaveBeenCalledWith('settlement_payments', 'date', '2026-05-01');

    expect(screen.getByRole('combobox', { name: 'Місяць' })).toHaveValue('2026-06');
    expect(tableRow('Заплатив він')).toEqual([eur(50), eur(160)]);
    expect(tableRow('Заплатила вона')).toEqual([eur(0), eur(30)]);
    expect(tableRow('Спільні покупки')).toEqual([eur(20), eur(150)]);
    expect(tableRow('Особисте його')).toEqual([eur(30), eur(30)]);
    expect(tableRow('Особисте її')).toEqual([eur(0), eur(10)]);
    expect(tableRow('Борг за покупки')).toEqual([
      `Вона винна йому ${eur(10)}`,
      `Вона винна йому ${eur(55)}`,
    ]);
    expect(tableRow('Залишок')).toEqual([`Він винен їй ${eur(10)}`, `Вона винна йому ${eur(35)}`]);
    expect(screen.queryByText('Поділене за частками')).not.toBeInTheDocument();
  });

  it('keeps the chosen month in the address', async () => {
    const user = userEvent.setup();
    const { router } = openSettlement();

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Місяць' }), '2026-05');

    await waitFor(() => expect(router.state.location.search).toEqual({ month: '2026-05' }));
    expect(tableRow('Залишок')[0]).toBe(`Вона винна йому ${eur(45)}`);
  });

  it('lists personal purchases with a way to their receipts', async () => {
    const user = userEvent.setup();
    openSettlement('/settlement?month=2026-05');

    const link = await screen.findByRole('link', { name: 'Відкрити чек' });
    expect(link).toHaveAttribute('href', '/edit/R1');
    expect(screen.getByText('Крем')).toBeInTheDocument();
    expect(screen.queryByText('Абонемент')).not.toBeInTheDocument();
    expect(screen.getByText('Для кого: Вона · платив він')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Показати за весь час/ }));

    expect(screen.getByText('Абонемент')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Відкрити чек' })).toHaveLength(2);
  });

  it('records cash handed back and takes it off the debt', async () => {
    const user = userEvent.setup();
    openSettlement();

    // The form opens with the one who owes now.
    expect(await screen.findByRole('combobox', { name: 'Хто кому' })).toHaveValue('hers');
    const submit = screen.getByRole('button', { name: 'Записати повернення' });
    expect(submit).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Сума, €' }), '35,00');
    await user.click(submit);

    await waitFor(() =>
      expect(balanceNow().getByText('Ніхто нікому не винен')).toBeInTheDocument(),
    );
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({ paid_by: HER, paid_to: HIM, amount_eur: 35, note: null }),
    );
    expect(screen.getByRole('textbox', { name: 'Сума, €' })).toHaveValue('');
  });

  it('deletes a repayment only after a second click', async () => {
    const user = userEvent.setup();
    openSettlement();

    await user.click(await screen.findByRole('button', { name: /^Видалити:/ }));
    expect(mocks.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Так, видалити' }));

    expect(await screen.findByText('Повернень ще не записано.')).toBeInTheDocument();
    expect(mocks.remove).toHaveBeenCalledWith('P1');
    expect(balanceNow().getByText(`Вона винна йому ${eur(55)}`)).toBeInTheDocument();
  });

  it('recounts after a receipt changes, as when its payer is corrected', async () => {
    const { client } = openSettlement();
    await screen.findByRole('region', { name: 'Борг зараз' });

    // The 100 € shared receipt turns out to have been paid by her.
    mocks.sums = [sum('2026-05', 'hers', 'shared', 100, 50), ...mocks.sums.slice(1)];
    await act(() => invalidateReceiptDerivedQueries(client));

    await waitFor(() =>
      expect(balanceNow().getByText(`Він винен їй ${eur(65)}`)).toBeInTheDocument(),
    );
  });

  it('says what it left out because neither of the two paid it', async () => {
    mocks.sums = [...mocks.sums, sum('2026-06', null, 'shared', 99, 49.5)];

    openSettlement();

    expect(await screen.findByRole('status')).toHaveTextContent(`Не враховано ${eur(99)}`);
    expect(balanceNow().getByText(`Вона винна йому ${eur(35)}`)).toBeInTheDocument();
  });

  it('asks to set up who is who before counting anything', async () => {
    mocks.tables.app_users = [
      { email: HIM, household_side: null },
      { email: HER, household_side: null },
    ];

    openSettlement();

    expect(await screen.findByText(/Ще не вказано/)).toBeInTheDocument();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
