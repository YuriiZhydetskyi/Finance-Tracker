import { render, screen } from '@testing-library/react';
import type { AgentWakeup, NotificationOverview } from '../api/notifications';
import { AgentWakeupStatus } from './AgentWakeupStatus';

const { state } = vi.hoisted(() => ({
  state: {
    overview: null as NotificationOverview | null,
    wakeups: [] as AgentWakeup[],
  },
}));

vi.mock('../api/notifications', () => ({
  useNotificationOverview: () => ({ data: state.overview, isError: false }),
  useAgentWakeups: () => ({ data: state.wakeups, isError: false }),
  useRequestStatusCheck: () => ({ isPending: false, isError: false, mutate: vi.fn() }),
}));

const OVERVIEW: NotificationOverview = {
  telegram_status: 'ready',
  telegram_bot_username: 'example_bot',
  claude_status: 'ready',
  check_pending: false,
  wakeups_pending: 0,
  wakeup_reasons: {},
  wakeup_blocker: 'idle',
  wakeup_next_at: null,
  wakeups_last_day: 3,
  wakeup_daily_cap: 12,
  wakeup_min_gap_minutes: 10,
};
const WAKEUP: AgentWakeup = {
  id: 'w1',
  status: 'started',
  reasons: { receipt_awaiting_recognition: 3, packaging_photo: 1 },
  session_url: 'https://claude.ai/code/session_1',
  http_status: 200,
  error: null,
  created_at: '2026-12-29T10:00:00Z',
};

beforeEach(() => {
  state.overview = OVERVIEW;
  state.wakeups = [];
});

describe('AgentWakeupStatus', () => {
  it('shows when Claude was last woken, why, and a link to the session', () => {
    state.wakeups = [WAKEUP];
    render(<AgentWakeupStatus />);
    expect(
      screen.getByText('чеки чекають на розпізнавання: 3, нові файли з етикетками: 1'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити сесію' })).toHaveAttribute(
      'href',
      'https://claude.ai/code/session_1',
    );
    expect(screen.getByText(/Запусків за добу: 3 з 12/)).toBeInTheDocument();
  });

  it('explains what the pending events are waiting for', () => {
    state.overview = {
      ...OVERVIEW,
      wakeups_pending: 2,
      wakeup_reasons: { receipt_without_cards: 1, something_new: 1 },
      wakeup_blocker: 'run_active',
    };
    render(<AgentWakeupStatus />);
    expect(
      screen.getByText(
        /Чекає на Claude: нові чеки з товарами без картки: 1, інша причина: 1\. Зараз: Claude уже працює/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Claude ще не запускався.')).toBeInTheDocument();
  });

  it('names files left over from an earlier run, both waiting and in the history', () => {
    state.overview = {
      ...OVERVIEW,
      wakeups_pending: 2,
      wakeup_reasons: { still_waiting: 2 },
      wakeup_blocker: 'collecting',
    };
    state.wakeups = [{ ...WAKEUP, reasons: { still_waiting: 5 } }];
    render(<AgentWakeupStatus />);
    expect(
      screen.getByText(/Чекає на Claude: файли, які лишилися після попереднього запуску: 2/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('файли, які лишилися після попереднього запуску: 5'),
    ).toBeInTheDocument();
  });

  it('points at the secrets when the trigger is missing or refused', () => {
    state.overview = { ...OVERVIEW, claude_status: 'missing' };
    const { rerender } = render(<AgentWakeupStatus />);
    expect(screen.getByText(/CLAUDE_FIRE_URL і CLAUDE_FIRE_TOKEN/)).toBeInTheDocument();

    state.overview = { ...OVERVIEW, claude_status: 'rejected' };
    state.wakeups = [
      { ...WAKEUP, status: 'failed', http_status: 401, session_url: null, error: 'x' },
    ];
    rerender(<AgentWakeupStatus key="refused" />);
    expect(screen.getByText(/Claude відхилив запит на запуск/)).toBeInTheDocument();
    expect(screen.getByText('не запущено (HTTP 401)')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Відкрити сесію' })).not.toBeInTheDocument();
  });
});
