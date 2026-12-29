// Webhook of the Telegram bot: links a chat to a user of the app and unlinks it.
// Runtime-portable: no Deno globals here (those live in index.ts and config.ts).
//
// Anyone can write to a Telegram bot. A chat that is not linked gets the same
// fixed answer whatever it sends, so it learns nothing about the app or about
// whether a code was wrong, used or expired.

import type { SupabaseClient } from '@supabase/supabase-js';
import { sha256Hex } from '../_shared/encoding.ts';
import { webhookSecret } from './webhook-secret.ts';

export const REPLIES = {
  linked:
    'Telegram підключено. Сюди приходитимуть сповіщення з Finance Tracker. Вимкнути їх: /stop',
  resumed: 'Сповіщення знову увімкнено. Вимкнути їх: /stop',
  stopped: 'Сповіщення вимкнено. Підключити знову можна в налаштуваннях застосунку.',
  fixed:
    'Цей бот лише надсилає особисті сповіщення й не відповідає на повідомлення. ' +
    'Якщо посилання для підключення не спрацювало, створи нове.',
} as const;

const LINK_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type WebhookDeps = {
  db: Pick<SupabaseClient, 'rpc'>;
  botToken: string | null;
  log: Pick<Console, 'info' | 'error'>;
};

type Update = {
  message?: {
    text?: unknown;
    chat?: { id?: unknown; type?: unknown };
  };
};

export function createHandler(deps: WebhookDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const provided = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
    if (!deps.botToken || !provided || !(await isWebhookSecret(provided, deps.botToken))) {
      return json({ error: 'Unauthorized' }, 401);
    }

    const message = readMessage(await request.text());
    // Any other update is acknowledged, or Telegram would keep repeating it.
    if (!message) return json({});
    try {
      const reply = await respond(deps, message.chatId, message.text);
      deps.log.info('telegram webhook', { reply });
      // Answering in the response body saves a call to the Bot API.
      return json({ method: 'sendMessage', chat_id: message.chatId, text: REPLIES[reply] });
    } catch {
      deps.log.error('telegram webhook failed');
      // Telegram repeats the update later; linking twice from one chat is safe.
      return json({ error: 'Internal error' }, 500);
    }
  };
}

async function respond(
  deps: WebhookDeps,
  chatId: number,
  text: string,
): Promise<keyof typeof REPLIES> {
  const [, command, argument] = /^\/(start|stop)(?:@\w+)?(?:\s+(\S+))?\s*$/.exec(text) ?? [];
  if (command === 'stop') {
    return (await rpc(deps, 'stop_telegram_chat', { p_chat_id: chatId })) ? 'stopped' : 'fixed';
  }
  if (command === 'start' && !argument) {
    return (await rpc(deps, 'resume_telegram_chat', { p_chat_id: chatId })) ? 'resumed' : 'fixed';
  }
  if (command === 'start' && argument && LINK_CODE_PATTERN.test(argument)) {
    const linked = await rpc(deps, 'link_telegram_chat', {
      p_chat_id: chatId,
      p_code_hash: await sha256Hex(argument),
    });
    return linked ? 'linked' : 'fixed';
  }
  return 'fixed';
}

async function rpc(
  deps: WebhookDeps,
  name: string,
  args: Record<string, unknown>,
): Promise<boolean> {
  const { data, error } = await deps.db.rpc(name, args);
  if (error) throw new Error('Database call failed');
  return data === true;
}

/** Only private chats: in a group every member would read the notifications. */
function readMessage(body: string): { chatId: number; text: string } | null {
  let update: Update | null;
  try {
    update = JSON.parse(body) as Update | null;
  } catch {
    return null;
  }
  const chat = update?.message?.chat;
  if (chat?.type !== 'private' || !Number.isSafeInteger(chat.id)) return null;
  const text = update?.message?.text;
  return { chatId: chat.id as number, text: typeof text === 'string' ? text : '' };
}

/** Comparing digests keeps the time independent of how much of the secret is right. */
async function isWebhookSecret(provided: string, botToken: string): Promise<boolean> {
  return (await sha256Hex(provided)) === (await sha256Hex(await webhookSecret(botToken)));
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
