import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { makeShoppingItem, type ShoppingListItem } from '@finance-tracker/domain';
import { routeTree } from '@/routeTree.gen';
import { PRELOAD_ROUTE_TIMEOUT_MS, preloadRoute } from '@/test/preload-route';
import { renderWithQueryClient } from '@/test/query-client';

type Server = {
  overview: Record<string, unknown>;
  calls: { name: string; args: unknown }[];
  error: { code: string; message: string } | null;
};
const server = vi.hoisted((): Server => ({ overview: {}, calls: [], error: null }));

vi.mock('@/shared/lib/supabase-client', () => {
  const answer = (data: unknown, error: unknown = null) => {
    const result = Promise.resolve({ data, error });
    return Object.assign(result, { abortSignal: () => result });
  };
  return {
    supabase: {
      rpc: (name: string, args: unknown) => {
        if (name === 'shopping_list_overview') return answer(server.overview);
        if (name === 'search_shopping_products') {
          return answer([
            {
              kind: 'family',
              target_id: 'cheese',
              name: 'Сир',
              brand: null,
              store: null,
              family_name: null,
              purchases_count: 5,
              last_purchased_on: '2026-06-01',
            },
          ]);
        }
        server.calls.push({ name, args });
        return answer(null, server.error);
      },
      from: (name: string) => ({
        upsert: (args: unknown) => {
          server.calls.push({ name, args });
          return answer(null);
        },
      }),
    },
  };
});
vi.mock('@/features/auth', () => ({
  Header: () => null,
  RequireAuth: ({ children }: { children: React.ReactNode }) => children,
  useCurrentUser: () => ({ data: { email: 'me@example.com' } }),
}));
vi.mock('@/features/products/api/use-products', () => ({
  productsQueryOptions: {},
  useProductTaxonomy: () => ({
    data: {
      families: [{ id: 'milk', name_uk: 'Молоко', name_en: 'Milk', name_de: 'Milch' }],
      variants: [],
    },
  }),
}));

const today = new Date().toISOString().slice(0, 10);

function item(title: string, fields: Partial<ShoppingListItem> = {}): ShoppingListItem {
  return {
    ...makeShoppingItem({
      title,
      added_by: 'other@example.com',
      created_at: '2026-06-10T10:00:00Z',
    }),
    ...fields,
  };
}

async function open(items: ShoppingListItem[], url = '/shopping-list', extra = {}) {
  server.overview = {
    generated_at: 'now',
    items,
    preferences: [],
    opening_hours: [],
    hours_exceptions: [],
    stores: ['Testmarkt'],
    advice: null,
    ...extra,
  };
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  renderWithQueryClient(<RouterProvider router={router} />);
  await screen.findByRole('heading', { name: 'Список покупок' });
  return router;
}

beforeEach(() => {
  server.calls = [];
  server.error = null;
});

beforeAll(() => preloadRoute('/shopping-list'), PRELOAD_ROUTE_TIMEOUT_MS);

describe('/shopping-list', () => {
  it('groups by urgency and crosses an item off with one tap', async () => {
    const bread = item('Хліб');
    await open([bread, item('Порошок', { status: 'waiting' })]);
    const needed = await screen.findByRole('region', { name: 'Потрібно зараз' });
    expect(within(needed).getByText('Хліб')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Чекає на знижку' })).getByText('Порошок'),
    ).toBeInTheDocument();

    server.overview = {
      ...server.overview,
      items: [
        {
          ...bread,
          status: 'bought',
          previous_status: 'needed',
          bought_at: '2026-06-10T12:00:00Z',
          bought_source: 'manual',
        },
      ],
    };
    fireEvent.click(screen.getByRole('button', { name: 'Куплено: Хліб' }));
    const bought = await screen.findByRole('region', { name: 'Нещодавно куплено' });
    expect(within(bought).getByText('Хліб')).toBeInTheDocument();
    await waitFor(() =>
      expect(server.calls).toEqual([
        { name: 'apply_shopping_item_action', args: { p_id: bread.id, p_action: 'buy' } },
      ]),
    );
  });

  it('links a crossed-off item to its receipt and undoes it', async () => {
    const milk = item('Молоко', {
      status: 'bought',
      previous_status: 'needed',
      bought_at: '2026-06-10T12:00:00Z',
      bought_source: 'receipt',
      bought_receipt: { id: 'r1', store: 'Testmarkt', date: today },
    });
    await open([milk]);
    const link = await screen.findByRole('link', { name: /за чеком Testmarkt/ });
    expect(link).toHaveAttribute('href', '/edit/r1');
    fireEvent.click(screen.getByRole('button', { name: 'Повернути у список: Молоко' }));
    await waitFor(() =>
      expect(server.calls[0]).toEqual({
        name: 'apply_shopping_item_action',
        args: { p_id: milk.id, p_action: 'restore' },
      }),
    );
  });

  it('asks about a weaker match instead of deciding', async () => {
    const coffee = item('Кава', {
      status: 'waiting',
      suggested_purchase: {
        receipt_id: 'r2',
        store: 'Testmarkt',
        date: today,
        product_name: 'Kaffee',
      },
    });
    await open([coffee]);
    expect(await screen.findByText(/Схоже, вже куплено: Kaffee/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ні, ще треба: Кава' }));
    await waitFor(() =>
      expect(server.calls[0]?.args).toEqual({
        p_id: coffee.id,
        p_action: 'dismiss',
        p_receipt_id: 'r2',
      }),
    );
  });

  it('ties a typed family name, offers bought products, and refuses a duplicate', async () => {
    await open([item('Хліб')]);
    const field = await screen.findByLabelText('Що купити');
    const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Додати' }));

    fireEvent.change(field, { target: { value: 'хліб' } });
    submit();
    expect(await screen.findByText('«Хліб» вже у списку')).toBeInTheDocument();
    expect(server.calls).toEqual([]);

    fireEvent.change(field, { target: { value: 'молоко' } });
    submit();
    await waitFor(() => expect(server.calls).toHaveLength(1));
    expect(server.calls[0]?.args).toMatchObject({ title: 'молоко', product_family_id: 'milk' });
    expect(field).toHaveValue('');

    fireEvent.click(screen.getByLabelText('Не терміново, чекаємо знижки'));
    fireEvent.change(field, { target: { value: 'сир' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Сир/ }));
    await waitFor(() => expect(server.calls).toHaveLength(2));
    expect(server.calls[1]?.args).toMatchObject({
      title: 'Сир',
      product_family_id: 'cheese',
      status: 'waiting',
    });
  });

  it('saves only the edited field and keeps the form on a conflict', async () => {
    const bread = item('Хліб');
    await open([bread]);
    fireEvent.click(await screen.findByRole('button', { name: /^Хліб/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Кількість'), { target: { value: 'дві' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Перевір поля');
    expect(server.calls).toEqual([]);

    server.error = { code: 'PT409', message: 'changed' };
    fireEvent.change(within(dialog).getByLabelText('Кількість'), { target: { value: '1,5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).toHaveTextContent('змінили на іншому пристрої'),
    );
    expect(server.calls[0]?.args).toEqual({
      p_id: bread.id,
      p_changes: { quantity: 1.5, unit: 'pcs' },
      p_expected: { quantity: null, unit: null },
    });
    expect(within(dialog).getByLabelText('Кількість')).toHaveValue('1,5');
    // Reported once: closing the dialog does not repeat it on the page.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Закрити' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('takes a refused tap back, says so, and repeats it on request', async () => {
    await open([item('Хліб')]);
    server.error = { code: 'P0001', message: 'відмова' };
    fireEvent.click(await screen.findByRole('button', { name: 'Куплено: Хліб' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('«Хліб»: Не вдалося зберегти');
    expect(screen.getByRole('button', { name: 'Куплено: Хліб' })).toBeInTheDocument();

    server.error = null;
    fireEvent.click(screen.getByRole('button', { name: 'Повторити' }));
    await waitFor(() => expect(server.calls).toHaveLength(2));
    expect(server.calls[1]).toEqual(server.calls[0]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('removes from the dialog with a way back', async () => {
    const bread = item('Хліб');
    await open([bread]);
    fireEvent.click(await screen.findByRole('button', { name: /^Хліб/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Прибрати' }));
    expect(await screen.findByText('«Хліб» прибрано')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Повернути' }));
    await waitFor(() =>
      expect(server.calls.map((call) => (call.args as { p_action: string }).p_action)).toEqual([
        'remove',
        'restore',
      ]),
    );
    expect(await screen.findByRole('button', { name: 'Куплено: Хліб' })).toBeInTheDocument();
  });

  it('opens the store view from the URL and explains the choice', async () => {
    await open(
      [item('Молоко', { family_id: 'milk', product_family_id: 'milk' }), item('Стрічка')],
      '/shopping-list?view=stores',
      {
        preferences: [
          {
            product_family_id: 'milk',
            family_name: 'Молоко',
            stores: ['Testmarkt'],
            note: null,
            updated_at: 'v1',
          },
        ],
      },
    );
    const store = await screen.findByRole('region', { name: 'Testmarkt' });
    expect(within(store).getByText('улюблений магазин')).toBeInTheDocument();
    expect(within(store).getByText('години роботи не вказані')).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Магазин невідомий' })).getByText('Стрічка'),
    ).toBeInTheDocument();
  });

  it('shows the advice as plain text with its date', async () => {
    await open([], '/shopping-list', {
      advice: {
        id: 'a',
        body: '<b>Спершу</b> молоко',
        items: [{ text: 'Молоко', store: 'Testmarkt' }],
        created_at: `${today}T10:00:00Z`,
        valid_until: '2099-01-01T10:00:00Z',
      },
    });
    expect(await screen.findByText('<b>Спершу</b> молоко')).toBeInTheDocument();
    expect(screen.getByText(/^від .+, діє до/)).toBeInTheDocument();
  });
});
