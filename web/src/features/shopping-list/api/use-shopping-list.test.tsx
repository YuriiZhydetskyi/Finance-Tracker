import { focusManager } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  makeShoppingItem,
  type ShoppingListItem,
  type ShoppingListOverview,
} from '@finance-tracker/domain';
import { QueryClientWrapper } from '@/test/query-client';
import type { ShoppingChange } from '../types';
import {
  useFailedShoppingChanges,
  useShoppingChangeMutation,
} from './use-shopping-change-mutation';
import { useShoppingList } from './use-shopping-list';

type Pending = { change: ShoppingChange; resolve: () => void; reject: (error: Error) => void };
const server = vi.hoisted(() => ({
  items: [] as unknown[],
  reads: 0,
  pending: [] as unknown[],
}));
const pending = () => server.pending as Pending[];

vi.mock('@/shared/lib/supabase-client', () => ({
  supabase: {
    rpc: () => ({
      abortSignal: () => {
        server.reads += 1;
        return Promise.resolve({
          data: {
            generated_at: 'now',
            items: structuredClone(server.items),
            preferences: [],
            opening_hours: [],
            hours_exceptions: [],
            stores: [],
            advice: null,
          } satisfies Omit<ShoppingListOverview, 'items'> & { items: unknown[] },
          error: null,
        });
      },
    }),
  },
}));
vi.mock('./send-shopping-change', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isNetworkFailure: () => false,
  sendShoppingChange: (change: ShoppingChange) =>
    new Promise<void>((resolve, reject) => server.pending.push({ change, resolve, reject })),
}));

const item = (title: string): ShoppingListItem =>
  makeShoppingItem({ title, added_by: 'a@example.com', created_at: '2026-06-10T10:00:00Z' });

function renderList() {
  return renderHook(
    () => ({
      list: useShoppingList(),
      mutation: useShoppingChangeMutation(),
      failed: useFailedShoppingChanges(),
    }),
    { wrapper: QueryClientWrapper },
  );
}

const buy = (target: ShoppingListItem): ShoppingChange => ({
  type: 'act',
  item: target,
  action: 'buy',
  receipt_id: null,
  at: '2026-06-10T12:00:00Z',
});

beforeEach(() => {
  server.items = [];
  server.reads = 0;
  server.pending = [];
});

afterEach(() => focusManager.setFocused(undefined));

describe('the shared list with unsent changes', () => {
  it('shows a change at once, keeps it through a refetch, and reads again after the last one', async () => {
    const [milk, bread] = [item('Молоко'), item('Хліб')];
    server.items = [milk, bread];
    const { result } = renderList();
    await waitFor(() => expect(result.current.list.overview).toBeDefined());
    const statuses = () => result.current.list.overview?.items.map((entry) => entry.status);

    act(() => result.current.mutation.mutate(buy(milk)));
    await waitFor(() => expect(statuses()).toEqual(['bought', 'needed']));

    // The phone is picked up before the server knows; its answer must not bring milk back.
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(server.reads).toBe(2));
    expect(statuses()).toEqual(['bought', 'needed']);

    act(() => result.current.mutation.mutate(buy(bread)));
    await waitFor(() => expect(statuses()).toEqual(['bought', 'bought']));
    // One at a time, in the order of the taps.
    expect(pending()).toHaveLength(1);
    expect(result.current.list.unsentCount).toBe(2);

    server.items = [{ ...milk, status: 'bought', previous_status: 'needed' }, bread];
    act(() => pending()[0]!.resolve());
    await waitFor(() => expect(pending()).toHaveLength(2));
    expect(statuses()).toEqual(['bought', 'bought']);

    const readsWhileQueued = server.reads;
    server.items = [milk, bread].map((entry) => ({
      ...entry,
      status: 'bought',
      previous_status: 'needed',
    }));
    act(() => pending()[1]!.resolve());
    await waitFor(() => expect(server.reads).toBe(readsWhileQueued + 1));
    await waitFor(() => expect(result.current.list.unsentCount).toBe(0));
    expect(statuses()).toEqual(['bought', 'bought']);
  });

  it('takes a refused change back and reports it', async () => {
    const milk = item('Молоко');
    server.items = [milk];
    const { result } = renderList();
    await waitFor(() => expect(result.current.list.overview).toBeDefined());
    act(() => result.current.mutation.mutate(buy(milk)));
    await waitFor(() => expect(result.current.list.overview?.items[0]?.status).toBe('bought'));

    act(() => pending()[0]!.reject(new Error('відмова')));
    await waitFor(() => expect(result.current.failed).toHaveLength(1));
    expect(result.current.failed[0]).toMatchObject({
      change: { type: 'act' },
      error: { message: 'відмова' },
    });
    expect(result.current.list.overview?.items[0]?.status).toBe('needed');
  });
});
