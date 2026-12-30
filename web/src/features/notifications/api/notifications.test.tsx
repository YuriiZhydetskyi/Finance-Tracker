import type { PropsWithChildren } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  parseReasons,
  telegramRecipientQueryKey,
  useCreateTelegramLinkCode,
  useNotificationOverview,
  useSetNotificationKinds,
  useTelegramRecipient,
} from './notifications';

const { rpcMock, selectMock } = vi.hoisted(() => ({ rpcMock: vi.fn(), selectMock: vi.fn() }));

vi.mock('@/shared/lib/supabase-client', () => ({
  supabase: { rpc: rpcMock, from: () => ({ select: selectMock }) },
}));

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

beforeEach(() => {
  rpcMock.mockReset();
  selectMock.mockReset();
});

describe('notifications api', () => {
  it('never asks for chat_id, which clients may not read', async () => {
    selectMock.mockReturnValue({ maybeSingle: () => Promise.resolve({ data: null, error: null }) });
    const { result } = renderHook(() => useTelegramRecipient(), { wrapper: setup().wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(selectMock).toHaveBeenCalledWith('owner_email, kinds, linked_at, unreachable_at');
  });

  it('reads the overview row with its reasons', async () => {
    rpcMock.mockReturnValue({
      single: () =>
        Promise.resolve({
          data: { telegram_status: 'missing', wakeup_reasons: { packaging_photo: 2, odd: 'x' } },
          error: null,
        }),
    });
    const { result } = renderHook(() => useNotificationOverview(), { wrapper: setup().wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(rpcMock).toHaveBeenCalledWith('notification_overview');
    expect(result.current.data?.wakeup_reasons).toEqual({ packaging_photo: 2 });
  });

  it('passes the address of the app along with the request for a link code', async () => {
    rpcMock.mockResolvedValue({ data: 'one-time-code', error: null });
    const { result } = renderHook(() => useCreateTelegramLinkCode(), { wrapper: setup().wrapper });
    await act(() => result.current.mutateAsync());
    expect(rpcMock).toHaveBeenCalledWith('create_telegram_link_code', {
      p_app_url: window.location.origin,
    });
    await waitFor(() => expect(result.current.data).toBe('one-time-code'));
  });

  it('saves the kinds, reloads the link and passes a refusal on', async () => {
    const { queryClient, wrapper } = setup();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useSetNotificationKinds(), { wrapper });
    rpcMock.mockResolvedValueOnce({ error: null });
    await act(() => result.current.mutateAsync(['info']));
    expect(rpcMock).toHaveBeenCalledWith('set_notification_kinds', { p_kinds: ['info'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: telegramRecipientQueryKey });

    const refusal = { message: 'Telegram is not linked' };
    rpcMock.mockResolvedValueOnce({ error: refusal });
    await expect(result.current.mutateAsync(['info'])).rejects.toBe(refusal);
  });
});

describe('parseReasons', () => {
  it('tolerates anything that is not an object of numbers', () => {
    expect(parseReasons(null)).toEqual({});
    expect(parseReasons(['x'])).toEqual({});
    expect(parseReasons({ a: 1, b: null })).toEqual({ a: 1 });
  });
});
