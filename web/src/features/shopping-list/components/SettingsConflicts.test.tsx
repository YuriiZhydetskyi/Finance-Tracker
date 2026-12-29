import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithQueryClient } from '@/test/query-client';
import { useShoppingList } from '../api/use-shopping-list';
import { HoursEditor } from './HoursEditor';
import { PreferencesEditor } from './PreferencesEditor';

// The editors on the live list, with this phone's unsent changes laid over it: an
// editor can lose its own row while the change is on its way.
type Row = Record<string, unknown>;
type Answer = { data: unknown; error: { code: string; message: string } | null };

type Server = { tables: Record<string, Row[]>; refusal: Answer['error']; version: number };

const server = vi.hoisted((): Server => ({ tables: {}, refusal: null, version: 1 }));
const preferences = () => server.tables.shopping_store_preferences!;

vi.mock('@/shared/lib/supabase-client', () => {
  const run = (table: string, method: string, body: unknown, filters: [string, unknown][]) => {
    const rows = server.tables[table]!;
    const matches = (row: Row) => filters.every(([key, value]) => row[key] === value);
    if (method !== 'select' && server.refusal) return { data: null, error: server.refusal };
    if (method === 'upsert') {
      rows.push(...(body as Row[]));
    } else if (method === 'insert') {
      const row = body as Row;
      if (rows.some((entry) => entry.product_family_id === row.product_family_id)) {
        return { data: null, error: { code: '23505', message: 'duplicate' } };
      }
      rows.push({ ...row, updated_at: `v${String(++server.version)}` });
    }
    const found = rows.filter(matches);
    if (method === 'update') {
      for (const row of found) {
        Object.assign(row, body, { updated_at: `v${String(++server.version)}` });
      }
    }
    if (method === 'delete') server.tables[table] = rows.filter((row) => !matches(row));
    return { data: structuredClone(found), error: null };
  };
  const from = (table: string) => {
    let method = 'select';
    let body: unknown;
    let isSingle = false;
    const filters: [string, unknown][] = [];
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (key: string, value: unknown) => {
        filters.push([key, value]);
        return chain;
      },
      maybeSingle: () => {
        isSingle = true;
        return chain;
      },
      // Slow enough for the unsent change to be on screen, as on a phone.
      then: (resolve: (answer: Answer) => unknown) =>
        new Promise((done) => setTimeout(done, 20)).then(() => {
          const answer = run(table, method, body, filters);
          return resolve(isSingle ? { ...answer, data: answer.data?.[0] ?? null } : answer);
        }),
    };
    for (const name of ['insert', 'update', 'upsert', 'delete']) {
      chain[name] = (value: unknown) => {
        method = name;
        body = value;
        return chain;
      };
    }
    return chain;
  };
  const overview = () => ({
    generated_at: 'now',
    items: [],
    preferences: server.tables.shopping_store_preferences!.map((row) => ({
      ...row,
      family_name: row.product_family_id === 'milk' ? 'Молоко' : 'Хліб',
    })),
    opening_hours: server.tables.store_opening_hours,
    hours_exceptions: [],
    stores: ['A', 'B', 'C'],
    advice: null,
  });
  return {
    supabase: {
      from,
      rpc: (name: string, args?: { p_store: string }) =>
        name === 'canonical_store_name'
          ? Promise.resolve({ data: args?.p_store, error: null })
          : {
              abortSignal: () =>
                Promise.resolve({ data: structuredClone(overview()), error: null }),
            },
    },
  };
});
vi.mock('@/features/products/api/use-products', () => ({
  useProductTaxonomy: () => ({
    data: {
      families: [
        { id: 'milk', name_uk: 'Молоко', name_en: 'Milk', name_de: 'Milch' },
        { id: 'bread', name_uk: 'Хліб', name_en: 'Bread', name_de: 'Brot' },
      ],
      variants: [],
    },
  }),
}));

function LiveSettings() {
  const { overview } = useShoppingList();
  if (!overview) return null;
  return (
    <>
      <PreferencesEditor overview={overview} />
      <HoursEditor overview={overview} />
    </>
  );
}

const button = (name: string) => screen.getByRole('button', { name });
const openMilk = async () => {
  renderWithQueryClient(<LiveSettings />);
  fireEvent.click(await screen.findByRole('button', { name: 'Змінити вподобання: Молоко' }));
};
/** The other phone saves its own version after this one has opened the form. */
const changeElsewhere = () =>
  Object.assign(preferences()[0]!, { stores: ['C'], updated_at: 'elsewhere' });

beforeEach(() => {
  server.refusal = null;
  server.tables = {
    shopping_store_preferences: [
      { product_family_id: 'milk', stores: ['A', 'B'], note: null, updated_at: 'v1' },
    ],
    store_opening_hours: [],
  };
});

describe('PreferencesEditor on a live list', () => {
  it('closes on a conflict, shows the other version, and the next change goes through', async () => {
    await openMilk();
    fireEvent.click(button('Вище: B'));
    changeElsewhere();
    fireEvent.click(button('Зберегти'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Вподобання «Молоко»');
    expect(alert).toHaveTextContent('твою зміну не збережено');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.getByText('C')).toBeInTheDocument();
    expect(preferences()[0]!.stores).toEqual(['C']);

    fireEvent.click(button('Змінити вподобання: Молоко'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Наступний вибір'), { target: { value: 'B' } });
    fireEvent.click(button('Зберегти'));
    await waitFor(() => expect(preferences()[0]!.stores).toEqual(['C', 'B']));
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says so when the preference was removed or created elsewhere', async () => {
    await openMilk();
    server.tables.shopping_store_preferences = [];
    fireEvent.click(button('Зберегти'));
    expect(await screen.findByRole('alert')).toHaveTextContent('твою зміну не збережено');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Змінити вподобання/ })).not.toBeInTheDocument();

    fireEvent.click(button('Додати вподобання'));
    fireEvent.change(screen.getByLabelText('Тип товару'), { target: { value: 'bread' } });
    fireEvent.change(screen.getByLabelText('Перший вибір'), { target: { value: 'A' } });
    preferences().push({
      product_family_id: 'bread',
      stores: ['B'],
      note: null,
      updated_at: 'elsewhere',
    });
    fireEvent.click(button('Зберегти'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Вподобання «Хліб»');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(button('Змінити вподобання: Хліб')).toBeInTheDocument();
  });

  it('does not lose the error when the removal is refused', async () => {
    await openMilk();
    changeElsewhere();
    fireEvent.click(button('Прибрати'));
    expect(await screen.findByRole('alert')).toHaveTextContent('твою зміну не збережено');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
    expect(preferences()).toHaveLength(1);

    fireEvent.click(button('Змінити вподобання: Молоко'));
    server.refusal = { code: '42501', message: 'відмова' };
    fireEvent.click(button('Прибрати'));
    // Nobody changed anything: the form stays, so the removal can be repeated.
    const form = await screen.findByRole('form', { name: 'Вподобання: Молоко' });
    expect(await within(form).findByRole('alert')).toHaveTextContent('Не вдалося прибрати');
    server.refusal = null;
    fireEvent.click(button('Прибрати'));
    await waitFor(() => expect(preferences()).toEqual([]));
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument());
  });
});

describe('HoursEditor on a live list', () => {
  const openNewStore = async () => {
    renderWithQueryClient(<LiveSettings />);
    fireEvent.change(await screen.findByLabelText('Ще один магазин'), { target: { value: 'B' } });
    fireEvent.click(button('Вказати години'));
    fireEvent.click(screen.getByLabelText('нд: зачинено'));
  };

  it('closes the form of a store that had no hours once they are saved', async () => {
    await openNewStore();
    fireEvent.click(button('Зберегти'));
    await waitFor(() => expect(server.tables.store_opening_hours).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('form', { name: /Години/ })).toBeNull());
    expect(button('Змінити години: B')).toBeInTheDocument();
  });

  it('keeps what was typed and says why when they are refused', async () => {
    await openNewStore();
    server.refusal = { code: '42501', message: 'відмова' };
    fireEvent.click(button('Зберегти'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не вдалося зберегти');
    expect(screen.getByLabelText('нд: зачинено')).toBeChecked();
  });
});
