import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../_shared/encoding.ts';
import { createHandler, REPLIES, type WebhookDeps } from './handler.ts';
import { webhookSecret } from './webhook-secret.ts';

const BOT_TOKEN = '123456:test-bot-token';
const SECRET = await webhookSecret(BOT_TOKEN);
const CODE = 'A'.repeat(43);

function setup(
  answers: Record<string, boolean | 'error'> = {},
  botToken: string | null = BOT_TOKEN,
) {
  const rpc = vi.fn((name: string, _args?: unknown) => {
    const answer = answers[name] ?? false;
    return Promise.resolve(
      answer === 'error'
        ? { data: null, error: { message: 'secret detail' } }
        : { data: answer, error: null },
    );
  });
  const log = { info: vi.fn(), error: vi.fn() };
  const deps: WebhookDeps = { db: { rpc } as unknown as WebhookDeps['db'], botToken, log };
  return { handle: createHandler(deps), rpc, log };
}

function update(text: unknown, options: { secret?: string | null; type?: string } = {}): Request {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  const secret = options.secret === undefined ? SECRET : options.secret;
  if (secret !== null) headers.set('X-Telegram-Bot-Api-Secret-Token', secret);
  return new Request('https://example.test/telegram-webhook', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      update_id: 1,
      message: { message_id: 1, chat: { id: 501, type: options.type ?? 'private' }, text },
    }),
  });
}

const replyOf = async (response: Response) =>
  ((await response.json()) as { text?: string }).text ?? null;

describe('telegram-webhook handler', () => {
  it('rejects a missing or wrong secret, and everything without a bot token', async () => {
    const { handle, rpc } = setup();
    expect((await handle(update('/stop', { secret: null }))).status).toBe(401);
    expect((await handle(update('/stop', { secret: SECRET.replace(/.$/, 'x') }))).status).toBe(401);
    expect((await handle(update('/stop', { secret: BOT_TOKEN }))).status).toBe(401);
    expect((await setup({}, null).handle(update('/stop'))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('derives a secret Telegram accepts and that does not contain the token', () => {
    expect(SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(SECRET).not.toContain('123456');
  });

  it('links the chat by the hash of the code and answers in the response', async () => {
    const { handle, rpc } = setup({ link_telegram_chat: true });
    const response = await handle(update(`/start ${CODE}`));
    expect(await response.json()).toEqual({
      method: 'sendMessage',
      chat_id: 501,
      text: REPLIES.linked,
    });
    expect(rpc).toHaveBeenCalledWith('link_telegram_chat', {
      p_chat_id: 501,
      p_code_hash: await sha256Hex(CODE),
    });
  });

  it('gives an unlinked chat the same answer to everything', async () => {
    const { handle } = setup();
    for (const text of [`/start ${CODE}`, '/start', '/start short', '/stop', 'hi', undefined]) {
      const response = await handle(update(text));
      expect(response.status).toBe(200);
      expect(await replyOf(response)).toBe(REPLIES.fixed);
    }
  });

  it('does not ask the database about ordinary messages', async () => {
    const { handle, rpc } = setup();
    await handle(update('hello /stop'));
    await handle(update('/start not-a-code'));
    expect(rpc).not.toHaveBeenCalled();
  });

  it('stops and resumes a linked chat', async () => {
    const { handle } = setup({ stop_telegram_chat: true, resume_telegram_chat: true });
    expect(await replyOf(await handle(update('/stop')))).toBe(REPLIES.stopped);
    expect(await replyOf(await handle(update('/start')))).toBe(REPLIES.resumed);
  });

  it('ignores groups and updates without a message', async () => {
    const { handle, rpc } = setup({ link_telegram_chat: true });
    const group = await handle(update(`/start ${CODE}`, { type: 'group' }));
    expect(group.status).toBe(200);
    expect(await group.json()).toEqual({});
    const other = new Request('https://example.test/telegram-webhook', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': SECRET },
      body: 'null',
    });
    expect((await handle(other)).status).toBe(200);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('asks Telegram to repeat the update after a database error, logging no personal data', async () => {
    const { handle, log } = setup({ link_telegram_chat: 'error' });
    expect((await handle(update(`/start ${CODE}`))).status).toBe(500);
    const logged = JSON.stringify([log.info.mock.calls, log.error.mock.calls]);
    expect(logged).not.toContain('501');
    expect(logged).not.toContain(CODE);
    expect(logged).not.toContain('secret detail');
  });
});
