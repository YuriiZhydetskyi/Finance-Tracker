import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NotificationOverview, TelegramRecipient } from '../api/notifications';
import { TelegramSettings } from './TelegramSettings';

const { state, mutations } = vi.hoisted(() => ({
  state: {
    overview: null as NotificationOverview | null,
    recipient: null as TelegramRecipient | null,
    code: undefined as string | undefined,
    waitingForLink: [] as (boolean | undefined)[],
  },
  mutations: {
    createCode: vi.fn(),
    setKinds: vi.fn(),
    sendTest: vi.fn(),
    unlink: vi.fn(),
    check: vi.fn(),
  },
}));

vi.mock('../api/notifications', () => {
  const idle = { isPending: false, isError: false, isSuccess: false, error: null };
  return {
    useNotificationOverview: () => ({ data: state.overview, isError: false }),
    useTelegramRecipient: (options?: { waitingForLink?: boolean }) => {
      state.waitingForLink.push(options?.waitingForLink);
      return { data: state.recipient, isSuccess: true, isError: false };
    },
    useCreateTelegramLinkCode: () => ({ ...idle, data: state.code, mutate: mutations.createCode }),
    useSetNotificationKinds: () => ({ ...idle, mutate: mutations.setKinds }),
    useSendTestNotification: () => ({ ...idle, mutate: mutations.sendTest }),
    useUnlinkTelegram: () => ({ ...idle, mutate: mutations.unlink }),
    useRequestStatusCheck: () => ({ ...idle, mutate: mutations.check }),
  };
});

const OVERVIEW: NotificationOverview = {
  telegram_status: 'ready',
  telegram_bot_username: 'example_bot',
  claude_status: 'ready',
  check_pending: false,
  wakeups_pending: 0,
  wakeup_reasons: {},
  wakeup_blocker: 'idle',
  wakeup_next_at: null,
  wakeups_last_day: 0,
  wakeup_daily_cap: 12,
  wakeup_min_gap_minutes: 10,
};
const RECIPIENT: TelegramRecipient = {
  owner_email: 'me@example.com',
  kinds: ['attention', 'photo_request'],
  linked_at: '2026-12-29T10:00:00Z',
  unreachable_at: null,
};

beforeEach(() => {
  state.overview = OVERVIEW;
  state.recipient = null;
  state.code = undefined;
  state.waitingForLink = [];
  Object.values(mutations).forEach((mock) => mock.mockReset());
});

describe('TelegramSettings', () => {
  it('says that the bot is not configured and offers no link', async () => {
    state.overview = { ...OVERVIEW, telegram_status: 'missing', telegram_bot_username: null };
    render(<TelegramSettings />);
    expect(screen.getByText(/Бота ще не налаштовано/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Підключити Telegram' })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Перевірити знову' }));
    expect(mutations.check).toHaveBeenCalled();
  });

  it('creates a one-time link and waits for the chat only while the link is shown', async () => {
    const { rerender } = render(<TelegramSettings />);
    expect(state.waitingForLink).not.toContain(true);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Підключити Telegram' }));
    expect(mutations.createCode).toHaveBeenCalled();

    state.code = 'C'.repeat(43);
    rerender(<TelegramSettings key="with-code" />);
    expect(screen.getByRole('link', { name: 'Відкрити @example_bot' })).toHaveAttribute(
      'href',
      `https://t.me/example_bot?start=${'C'.repeat(43)}`,
    );
    expect(state.waitingForLink).toContain(true);
  });

  it('changes one kind of message and keeps the others', async () => {
    state.recipient = RECIPIENT;
    const user = userEvent.setup();
    render(<TelegramSettings />);
    expect(screen.getByRole('checkbox', { name: /Що сфотографувати/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Підсумки/ })).not.toBeChecked();

    await user.click(screen.getByRole('checkbox', { name: /Поради до покупок/ }));
    expect(mutations.setKinds).toHaveBeenCalledWith(['photo_request', 'attention', 'advice']);
    await user.click(screen.getByRole('checkbox', { name: /Що сфотографувати/ }));
    expect(mutations.setKinds).toHaveBeenLastCalledWith(['attention']);
  });

  it('sends a test message and asks before unlinking', async () => {
    state.recipient = RECIPIENT;
    const user = userEvent.setup();
    render(<TelegramSettings />);
    await user.click(screen.getByRole('button', { name: 'Надіслати тестове' }));
    expect(mutations.sendTest).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Відключити Telegram' }));
    expect(mutations.unlink).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Відключити' }));
    expect(mutations.unlink).toHaveBeenCalled();
  });

  it('explains a blocked bot and offers to link again', () => {
    state.recipient = { ...RECIPIENT, unreachable_at: '2026-12-29T11:00:00Z' };
    render(<TelegramSettings />);
    expect(screen.getByRole('alert')).toHaveTextContent('бота заблоковано');
    expect(screen.getByRole('button', { name: 'Надіслати тестове' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Підключити Telegram' })).toBeInTheDocument();
  });
});
