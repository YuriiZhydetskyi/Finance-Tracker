import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ShoppingListOverview } from '@finance-tracker/domain';
import { renderWithQueryClient } from '@/test/query-client';
import type { ShoppingChange } from '../types';
import { HoursEditor } from './HoursEditor';
import { HoursExceptionsEditor } from './HoursExceptionsEditor';
import { PreferencesEditor } from './PreferencesEditor';

const sent = vi.hoisted(() => ({ changes: [] as unknown[] }));
vi.mock('@/shared/lib/supabase-client', () => ({ supabase: {} }));
vi.mock('../api/send-shopping-change', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isNetworkFailure: () => false,
  sendShoppingChange: (change: ShoppingChange) => {
    sent.changes.push(change);
    return Promise.resolve();
  },
}));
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

const overview: ShoppingListOverview = {
  generated_at: 'now',
  items: [],
  preferences: [
    {
      product_family_id: 'milk',
      family_name: 'Молоко',
      stores: ['A', 'B'],
      note: null,
      updated_at: 'v1',
    },
  ],
  opening_hours: [{ store: 'A', weekday: 1, closed: false, opens_at: '07:00', closes_at: '20:00' }],
  hours_exceptions: [],
  stores: ['A', 'B', 'C'],
  advice: null,
};

beforeEach(() => {
  sent.changes.length = 0;
});

describe('PreferencesEditor', () => {
  it('reorders stores and names the version it replaces', async () => {
    renderWithQueryClient(<PreferencesEditor overview={overview} />);
    fireEvent.click(screen.getByRole('button', { name: 'Змінити вподобання: Молоко' }));
    fireEvent.click(screen.getByRole('button', { name: 'Вище: B' }));
    // Typed but not added with the button: still saved.
    fireEvent.change(screen.getByLabelText('Наступний вибір'), { target: { value: 'C' } });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() =>
      expect(sent.changes).toEqual([
        {
          type: 'save_preference',
          preference: {
            product_family_id: 'milk',
            family_name: 'Молоко',
            stores: ['B', 'A', 'C'],
            note: null,
          },
          expected_updated_at: 'v1',
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument());
  });

  it('offers only families without a preference for a new one', () => {
    renderWithQueryClient(<PreferencesEditor overview={overview} />);
    fireEvent.click(screen.getByRole('button', { name: 'Додати вподобання' }));
    const options = within(screen.getByLabelText('Тип товару')).getAllByRole('option');
    expect(options.map((option) => option.getAttribute('value'))).toEqual(['', 'bread']);
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled();
  });
});

describe('HoursEditor', () => {
  it('writes only the changed days', async () => {
    renderWithQueryClient(<HoursEditor overview={overview} />);
    fireEvent.click(screen.getByRole('button', { name: 'Змінити години: A' }));
    fireEvent.click(screen.getByLabelText('нд: зачинено'));
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() =>
      expect(sent.changes).toEqual([
        {
          type: 'save_hours',
          store: 'A',
          days: [{ store: 'A', weekday: 7, closed: true, opens_at: null, closes_at: null }],
          cleared_weekdays: [],
        },
      ]),
    );
  });

  it('does not save a day with one time only', () => {
    renderWithQueryClient(<HoursEditor overview={overview} />);
    fireEvent.change(screen.getByLabelText('Ще один магазин'), { target: { value: 'B' } });
    fireEvent.click(screen.getByRole('button', { name: 'Вказати години' }));
    fireEvent.change(screen.getByLabelText('пн: відчиняється'), { target: { value: '08:00' } });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled();
  });
});

describe('HoursExceptionsEditor', () => {
  it('adds a closed day for all stores', async () => {
    renderWithQueryClient(<HoursExceptionsEditor overview={overview} today="2026-06-10" />);
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-06-15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Додати виняток' }));
    await waitFor(() => expect(sent.changes).toHaveLength(1));
    expect(sent.changes[0]).toMatchObject({
      type: 'add_hours_exception',
      exception: { store: null, date: '2026-06-15', closed: true, opens_at: null, closes_at: null },
    });
  });
});
