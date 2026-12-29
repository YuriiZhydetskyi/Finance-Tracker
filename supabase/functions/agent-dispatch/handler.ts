// HTTP handler called by pg_cron when a Telegram message or a Claude run is due.
// Runtime-portable: no Deno globals here (those live in index.ts and config.ts).
//
// All decisions about what is due and what happens after a failure are made in
// Postgres (ADR-0038). This function only claims, calls the outside world and
// reports the outcome back.

import type { SupabaseClient } from '@supabase/supabase-js';
import { type ClaudeTrigger, wakeupText } from './claude.ts';
import { formatMessage, type OutgoingMessage, type TelegramClient } from './telegram.ts';

const MAX_MESSAGES_PER_CALL = 30;
const TIME_BUDGET_MS = 60_000;
// Telegram asks for no more than one message per second in a chat.
const SAME_CHAT_PAUSE_MS = 1_100;
const REPORT_ATTEMPTS = 3;

export type DispatchDeps = {
  db: Pick<SupabaseClient, 'rpc'>;
  cronToken: string;
  telegram: TelegramClient | null;
  claude: ClaudeTrigger | null;
  now: () => number;
  sleep: (milliseconds: number) => Promise<void>;
  log: Pick<Console, 'info' | 'warn' | 'error'>;
};

type Wakeup = { id: string; reasons: Record<string, number> };
type Delivery = OutgoingMessage & { delivery_id: number; claim_id: string; chat_id: number };

export function createHandler(deps: DispatchDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    if (request.headers.get('Authorization') !== `Bearer ${deps.cronToken}`) {
      return json({ error: 'Unauthorized' }, 401);
    }

    const { data: verifyBot, error } = await deps.db.rpc('begin_agent_dispatch', {
      p_telegram_configured: deps.telegram !== null,
      p_claude_configured: deps.claude !== null,
    });
    if (error) {
      deps.log.error('agent-dispatch could not start', error.code);
      return json({ error: 'Dispatch state unavailable' }, 500);
    }

    // The run first: it is the slower one to become useful, and a refused call
    // queues a message that the second half then delivers.
    const wakeup = await guarded(deps, 'wake-up', () => wakeClaude(deps));
    const messages = await guarded(deps, 'messages', () =>
      deliverMessages(deps, verifyBot === true),
    );
    return json({ wakeup, messages }, wakeup === 'error' || messages === 'error' ? 500 : 200);
  };
}

/** One half failing must not stop the other. */
async function guarded<T>(
  deps: DispatchDeps,
  part: string,
  action: () => Promise<T>,
): Promise<T | 'error'> {
  try {
    return await action();
  } catch (error) {
    deps.log.error(`agent-dispatch ${part} failed`, error instanceof RpcError ? error.message : '');
    return 'error';
  }
}

async function wakeClaude(deps: DispatchDeps): Promise<string | null> {
  if (!deps.claude) return null;
  const wakeup = (await rpc(deps, 'claim_agent_wakeup')) as Wakeup | null;
  if (!wakeup) return null;
  const result = await deps.claude.fire(wakeupText(wakeup));
  await report(deps, 'complete_agent_wakeup', {
    p_wakeup_id: wakeup.id,
    p_outcome: result.kind,
    p_http_status: result.httpStatus,
    p_session_url: result.sessionUrl,
    p_error: result.error,
    p_retry_after_seconds: result.retryAfterSeconds,
  });
  deps.log.info('claude wake-up', { outcome: result.kind, http_status: result.httpStatus });
  return result.kind;
}

async function deliverMessages(
  deps: DispatchDeps,
  verifyBot: boolean,
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  if (!deps.telegram) return counts;
  if (verifyBot) {
    const bot = await deps.telegram.getBot();
    if (bot.kind !== 'unavailable') {
      await rpc(deps, 'record_telegram_bot', {
        p_accepted: bot.kind === 'ready',
        p_bot_username: bot.kind === 'ready' ? bot.username : null,
      });
    }
  }

  const startedAt = deps.now();
  const chats = new Set<number>();
  for (let index = 0; index < MAX_MESSAGES_PER_CALL; index += 1) {
    if (deps.now() - startedAt > TIME_BUDGET_MS) break;
    const delivery = (await rpc(deps, 'claim_notification_delivery')) as Delivery | null;
    if (!delivery) break;
    if (chats.has(delivery.chat_id)) await deps.sleep(SAME_CHAT_PAUSE_MS);
    chats.add(delivery.chat_id);

    const result = await deps.telegram.send(delivery.chat_id, formatMessage(delivery));
    await report(deps, 'complete_notification_delivery', {
      p_delivery_id: delivery.delivery_id,
      p_claim_id: delivery.claim_id,
      p_outcome: result.kind,
      p_error: result.kind === 'sent' ? null : result.error,
      p_retry_after_seconds: result.kind === 'rate_limited' ? result.retryAfterSeconds : null,
    });
    counts[result.kind] = (counts[result.kind] ?? 0) + 1;
  }
  if (Object.keys(counts).length > 0) deps.log.info('telegram messages', counts);
  return counts;
}

class RpcError extends Error {}

async function rpc(
  deps: DispatchDeps,
  name: string,
  args?: Record<string, unknown>,
): Promise<unknown> {
  const { data, error } = await deps.db.rpc(name, args);
  if (error) throw new RpcError(`${name} (${error.code})`);
  return data;
}

/**
 * The outside world has already acted, and a lost report means a repeated
 * message or ten minutes of doubt about a run, so it is worth insisting.
 */
async function report(
  deps: DispatchDeps,
  name: string,
  args: Record<string, unknown>,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rpc(deps, name, args);
      return;
    } catch (error) {
      if (attempt >= REPORT_ATTEMPTS) throw error;
      await deps.sleep(250 * attempt);
    }
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
