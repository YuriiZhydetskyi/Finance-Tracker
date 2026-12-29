import { describe, expect, it, vi } from 'vitest';
import type { ClaudeTrigger, FireOutcome } from './claude.ts';
import { createHandler, type DispatchDeps } from './handler.ts';
import type { SendOutcome, TelegramClient } from './telegram.ts';

type Result = { data: unknown; error: { message: string; code: string } | null };

const STARTED: FireOutcome = {
  kind: 'started',
  httpStatus: 200,
  sessionUrl: 'https://claude.ai/code/session_1',
  error: null,
  retryAfterSeconds: null,
};

const delivery = (id: number, chatId = 501) => ({
  delivery_id: id,
  claim_id: `claim-${String(id)}`,
  chat_id: chatId,
  title: 'Сфотографуй',
  body: 'Milch & Co',
  url: null,
  app_url: null,
});

function setup(
  options: {
    deliveries?: ReturnType<typeof delivery>[];
    wakeup?: unknown;
    verifyBot?: boolean;
    failing?: Record<string, number>;
    outcome?: SendOutcome;
    telegram?: TelegramClient | null;
    claude?: ClaudeTrigger | null;
  } = {},
) {
  const queue = [...(options.deliveries ?? [])];
  const failing = { ...options.failing };
  const rpc = vi.fn((name: string, _args?: Record<string, unknown>): Promise<Result> => {
    const failures = failing[name] ?? 0;
    if (failures > 0) {
      failing[name] = failures - 1;
      return Promise.resolve({ data: null, error: { message: 'secret row', code: '57014' } });
    }
    if (name === 'begin_agent_dispatch') {
      return Promise.resolve({ data: options.verifyBot ?? false, error: null });
    }
    if (name === 'claim_agent_wakeup') {
      return Promise.resolve({ data: options.wakeup ?? null, error: null });
    }
    if (name === 'claim_notification_delivery') {
      return Promise.resolve({ data: queue.shift() ?? null, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  });
  const send = vi.fn(() => Promise.resolve(options.outcome ?? { kind: 'sent' as const }));
  const getBot = vi.fn(() => Promise.resolve({ kind: 'ready' as const, username: 'example_bot' }));
  const fire = vi.fn(() => Promise.resolve(STARTED));
  const sleep = vi.fn(() => Promise.resolve());
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const deps: DispatchDeps = {
    db: { rpc } as unknown as DispatchDeps['db'],
    cronToken: 'cron-token',
    telegram: options.telegram === undefined ? { send, getBot } : options.telegram,
    claude: options.claude === undefined ? { fire } : options.claude,
    now: () => 0,
    sleep,
    log,
  };
  const calls = (name: string) =>
    rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
  return { handle: createHandler(deps), rpc, send, getBot, fire, sleep, log, calls };
}

const post = (token = 'cron-token') =>
  new Request('https://example.test/agent-dispatch', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: '{}',
  });

describe('agent-dispatch handler', () => {
  it('rejects a wrong cron token before touching the database', async () => {
    const { handle, rpc } = setup();
    expect((await handle(post('nope'))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('starts one run with reasons and counts, and reports the session', async () => {
    const { handle, fire, calls } = setup({
      wakeup: { id: 'w1', reasons: { receipt_awaiting_recognition: 10 } },
    });
    const response = await handle(post());
    expect(await response.json()).toEqual({ wakeup: 'started', messages: {} });
    expect(fire).toHaveBeenCalledTimes(1);
    expect(fire).toHaveBeenCalledWith(
      expect.stringContaining('receipts waiting for recognition: 10'),
    );
    expect(calls('complete_agent_wakeup')).toEqual([
      {
        p_wakeup_id: 'w1',
        p_outcome: 'started',
        p_http_status: 200,
        p_session_url: 'https://claude.ai/code/session_1',
        p_error: null,
        p_retry_after_seconds: null,
      },
    ]);
  });

  it('sends every claimed message once and pauses only within one chat', async () => {
    const { handle, send, sleep, calls } = setup({
      deliveries: [delivery(1), delivery(2, 502), delivery(3)],
    });
    const response = await handle(post());
    expect(await response.json()).toEqual({ wakeup: null, messages: { sent: 3 } });
    expect(send.mock.calls).toEqual([
      [501, '<b>Сфотографуй</b>\n\nMilch &amp; Co'],
      [502, '<b>Сфотографуй</b>\n\nMilch &amp; Co'],
      [501, '<b>Сфотографуй</b>\n\nMilch &amp; Co'],
    ]);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(calls('complete_notification_delivery')[0]).toEqual({
      p_delivery_id: 1,
      p_claim_id: 'claim-1',
      p_outcome: 'sent',
      p_error: null,
      p_retry_after_seconds: null,
    });
  });

  it('passes the flood-control pause on to the database', async () => {
    const { handle, calls } = setup({
      deliveries: [delivery(1)],
      outcome: { kind: 'rate_limited', error: 'http_429', retryAfterSeconds: 35 },
    });
    await handle(post());
    expect(calls('complete_notification_delivery')[0]).toMatchObject({
      p_outcome: 'rate_limited',
      p_retry_after_seconds: 35,
    });
  });

  it('stays idle without secrets and reports both halves as not configured', async () => {
    const { handle, calls, rpc } = setup({ telegram: null, claude: null });
    const response = await handle(post());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ wakeup: null, messages: {} });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(calls('begin_agent_dispatch')).toEqual([
      { p_telegram_configured: false, p_claude_configured: false },
    ]);
  });

  it('verifies the bot token when asked and stores the username', async () => {
    const { handle, calls } = setup({ verifyBot: true });
    await handle(post());
    expect(calls('record_telegram_bot')).toEqual([
      { p_accepted: true, p_bot_username: 'example_bot' },
    ]);
  });

  it('repeats a lost report instead of the message', async () => {
    const { handle, send, calls } = setup({
      deliveries: [delivery(1)],
      failing: { complete_notification_delivery: 2 },
    });
    expect((await handle(post())).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
    expect(calls('complete_notification_delivery')).toHaveLength(3);
  });

  it('still delivers messages when the wake-up half fails, and logs no details', async () => {
    const { handle, send, log } = setup({
      deliveries: [delivery(1)],
      failing: { claim_agent_wakeup: 1 },
    });
    const response = await handle(post());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ wakeup: 'error', messages: { sent: 1 } });
    expect(send).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify([log.info.mock.calls, log.error.mock.calls]);
    expect(logged).not.toContain('secret row');
    expect(logged).not.toContain('501');
    expect(logged).not.toContain('Milch');
  });

  it('does nothing when the state cannot be read', async () => {
    const { handle, send, fire } = setup({
      failing: { begin_agent_dispatch: 1 },
      deliveries: [delivery(1)],
      wakeup: { id: 'w1', reasons: {} },
    });
    expect((await handle(post())).status).toBe(500);
    expect(send).not.toHaveBeenCalled();
    expect(fire).not.toHaveBeenCalled();
  });
});
