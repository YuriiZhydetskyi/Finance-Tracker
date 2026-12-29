import { makeShoppingItem } from '@finance-tracker/domain';
import {
  ShoppingConflictError,
  isNetworkFailure,
  sendShoppingChange,
} from './send-shopping-change';

type Answer = { data?: unknown; error: { code: string; message: string } | null };
const server = vi.hoisted((): { calls: unknown[][]; answers: Answer[] } => ({
  calls: [],
  answers: [],
}));

vi.mock('@/shared/lib/supabase-client', () => {
  const builder = (path: unknown[]) => {
    const chain: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => {
        server.calls.push(path);
        const [name, args] = path as [string, { p_store?: string }];
        if (name === 'canonical_store_name') {
          const typed = args.p_store ?? '';
          return Promise.resolve({ data: typed === 'aldi' ? 'ALDI SÜD' : typed, error: null }).then(
            resolve,
          );
        }
        // The last answer is given to every further request.
        const answer = server.answers.length > 1 ? server.answers.shift() : server.answers[0];
        return Promise.resolve(answer).then(resolve);
      },
    };
    for (const method of [
      'insert',
      'upsert',
      'update',
      'delete',
      'eq',
      'in',
      'select',
      'maybeSingle',
    ]) {
      chain[method] = (...args: unknown[]) => builder([...path, method, ...args]);
    }
    return chain;
  };
  return {
    supabase: {
      from: (table: string) => builder([table]),
      rpc: (name: string, args: unknown) => builder([name, args]),
    },
  };
});

const answer = (...answers: Answer[]) => {
  server.answers = answers;
};
beforeEach(() => {
  server.calls.length = 0;
  answer({ data: [{}], error: null });
});

const DUPLICATE: Answer = { data: null, error: { code: '23505', message: 'duplicate' } };
const item = makeShoppingItem({
  title: 'Молоко',
  link: { kind: 'family', id: 'milk', name: 'Молоко', store: null },
  added_by: 'a@example.com',
  created_at: '2026-06-10T10:00:00Z',
});
const preference = {
  product_family_id: 'milk',
  family_name: 'Молоко',
  stores: ['A'],
  note: null,
  updated_at: '2026-06-01T10:00:00.123456+00:00',
};

describe('sendShoppingChange', () => {
  it('adds with the id made in the browser, repeatable, without claiming who added it', async () => {
    await sendShoppingChange({ type: 'add', item });
    const [table, method, row, options] = server.calls[0]!;
    expect([table, method]).toEqual(['shopping_list_items', 'upsert']);
    expect(row).toMatchObject({ id: item.id, title: 'Молоко', product_family_id: 'milk' });
    expect(row).not.toHaveProperty('added_by');
    expect(options).toEqual({ onConflict: 'id', ignoreDuplicates: true });
  });

  it('sends only the changed fields with the values the editor saw', async () => {
    await sendShoppingChange({ type: 'edit', item, changes: { quantity: 2, note: 'x' } });
    expect(server.calls[0]).toEqual([
      'update_shopping_item',
      {
        p_id: item.id,
        p_changes: { quantity: 2, note: 'x' },
        p_expected: { quantity: null, note: null },
      },
    ]);
  });

  it('turns HTTP 409 into a conflict', async () => {
    answer({ error: { code: 'PT409', message: 'changed' } });
    await expect(
      sendShoppingChange({ type: 'edit', item, changes: { quantity: 2 } }),
    ).rejects.toBeInstanceOf(ShoppingConflictError);
  });

  it('passes the receipt only when there is one', async () => {
    const act = { type: 'act', item, at: '' } as const;
    await sendShoppingChange({ ...act, action: 'buy', receipt_id: null });
    await sendShoppingChange({ ...act, action: 'dismiss', receipt_id: 'r1' });
    expect(server.calls.map((call) => call[1])).toEqual([
      { p_id: item.id, p_action: 'buy' },
      { p_id: item.id, p_action: 'dismiss', p_receipt_id: 'r1' },
    ]);
  });

  it('replaces a preference only in the version that was edited', async () => {
    const change = {
      type: 'save_preference',
      preference,
      expected_updated_at: preference.updated_at,
    } as const;
    await sendShoppingChange(change);
    expect(server.calls[0]).toEqual([
      'shopping_store_preferences',
      'update',
      { stores: ['A'], note: null },
      'eq',
      'product_family_id',
      'milk',
      'eq',
      'updated_at',
      preference.updated_at,
      'select',
      'product_family_id',
    ]);
    const changed = { data: { stores: ['B'], note: null }, error: null };
    answer({ data: [], error: null }, changed);
    await expect(sendShoppingChange(change)).rejects.toBeInstanceOf(ShoppingConflictError);
    answer({ data: [], error: null }, changed);
    await expect(
      sendShoppingChange({ type: 'delete_preference', preference }),
    ).rejects.toBeInstanceOf(ShoppingConflictError);
    // Removed by the other person: an edit of it is still a conflict.
    answer({ data: [], error: null }, { data: null, error: null });
    await expect(sendShoppingChange(change)).rejects.toBeInstanceOf(ShoppingConflictError);
  });

  it('treats a preference created meanwhile as a conflict', async () => {
    answer(DUPLICATE, { data: { stores: ['A'], note: 'інша' }, error: null });
    await expect(
      sendShoppingChange({ type: 'save_preference', preference, expected_updated_at: null }),
    ).rejects.toBeInstanceOf(ShoppingConflictError);
  });

  describe('a repeated request whose first answer was lost', () => {
    const typed = { ...preference, stores: ['aldi', 'A', 'ALDI SÜD'], note: 'смак' };
    const stored = { data: { stores: ['ALDI SÜD', 'A'], note: 'смак' }, error: null };

    it.each([
      ['a changed preference', preference.updated_at, { data: [], error: null }],
      ['a new preference', null, DUPLICATE],
    ])('finds %s already saved', async (_name, expected_updated_at, first) => {
      const change = { type: 'save_preference', preference: typed, expected_updated_at } as const;
      answer(first, stored);
      await expect(sendShoppingChange(change)).resolves.toBeUndefined();
      // The same stores in another order are another preference.
      answer(first, { data: { stores: ['A', 'ALDI SÜD'], note: 'смак' }, error: null });
      await expect(sendShoppingChange(change)).rejects.toBeInstanceOf(ShoppingConflictError);
    });

    it('finds the preference already removed', async () => {
      answer({ data: [], error: null }, { data: null, error: null });
      await expect(
        sendShoppingChange({ type: 'delete_preference', preference }),
      ).resolves.toBeUndefined();
    });

    it('finds its own exception, or one that says the same', async () => {
      const exception = {
        id: 'mine',
        store: 'aldi',
        date: '2026-06-15',
        closed: false,
        opens_at: '08:00',
        closes_at: '24:00',
        note: null,
      };
      const row = { ...exception, store: 'ALDI SÜD', opens_at: '08:00:00', closes_at: '24:00:00' };
      const send = (rows: unknown[]) => {
        answer(DUPLICATE, { data: rows, error: null });
        return sendShoppingChange({ type: 'add_hours_exception', exception });
      };
      await expect(send([row])).resolves.toBeUndefined();
      await expect(send([{ ...row, id: 'other' }])).resolves.toBeUndefined();
      for (const difference of [{ store: null }, { opens_at: '09:00:00' }, { note: 'свято' }]) {
        await expect(send([{ ...row, id: 'other', ...difference }])).rejects.toBeInstanceOf(
          ShoppingConflictError,
        );
      }
    });

    it('stays repeatable when the check itself loses the connection', async () => {
      answer({ data: [], error: null }, { data: null, error: { code: '', message: 'offline' } });
      const failure = await sendShoppingChange({ type: 'delete_preference', preference }).catch(
        (error: unknown) => error,
      );
      expect(isNetworkFailure(failure)).toBe(true);
    });
  });

  it('writes changed days and deletes cleared ones', async () => {
    const days = [{ store: 'A', weekday: 1, closed: true, opens_at: null, closes_at: null }];
    await sendShoppingChange({ type: 'save_hours', store: 'A', days, cleared_weekdays: [7] });
    expect(server.calls).toEqual([
      ['store_opening_hours', 'upsert', days, { onConflict: 'store,weekday' }],
      ['store_opening_hours', 'delete', 'eq', 'store', 'A', 'in', 'weekday', [7]],
    ]);
  });

  it('tells a lost connection from a refusal', async () => {
    const failure = async (code: string) => {
      answer({ error: { code, message: 'x' } });
      return sendShoppingChange({ type: 'add', item }).catch((error: unknown) => error);
    };
    expect(isNetworkFailure(await failure(''))).toBe(true);
    expect(isNetworkFailure(await failure('42501'))).toBe(false);
  });
});
