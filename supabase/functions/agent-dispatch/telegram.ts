// Telegram Bot API client and message formatting. Runtime-portable.
//
// The bot token is part of the request URL, and fetch errors quote that URL, so
// nothing thrown here is ever logged or stored: failures become short codes.

const API_ORIGIN = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 10_000;
// Telegram counts characters after the markup is parsed. UTF-16 units are never
// fewer than what it counts, so staying below in units is always safe.
const MAX_MESSAGE_LENGTH = 4096;
const LINK_TEXT = 'Відкрити';

export type OutgoingMessage = {
  title: string;
  body: string;
  url: string | null;
  app_url: string | null;
};

export type SendOutcome =
  | { kind: 'sent' }
  | { kind: 'rate_limited'; error: string; retryAfterSeconds: number }
  | { kind: 'token_rejected' | 'unreachable' | 'failed' | 'retry'; error: string };

export type BotIdentity =
  { kind: 'ready'; username: string } | { kind: 'rejected' } | { kind: 'unavailable' };

export type TelegramClient = {
  getBot: () => Promise<BotIdentity>;
  send: (chatId: number, html: string) => Promise<SendOutcome>;
};

type ApiAnswer = {
  ok?: boolean;
  result?: { username?: unknown };
  description?: unknown;
  parameters?: { retry_after?: unknown };
};

export function createTelegramClient(options: {
  token: string;
  fetch: typeof fetch;
}): TelegramClient {
  const call = async (
    method: string,
    payload: Record<string, unknown>,
  ): Promise<{ status: number; answer: ApiAnswer } | null> => {
    try {
      const response = await options.fetch(`${API_ORIGIN}/bot${options.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return { status: response.status, answer: await readAnswer(response) };
    } catch {
      return null;
    }
  };

  return {
    async getBot() {
      const result = await call('getMe', {});
      if (!result) return { kind: 'unavailable' };
      const username = result.answer.result?.username;
      if (
        result.answer.ok === true &&
        typeof username === 'string' &&
        /^\w{5,32}$/.test(username)
      ) {
        return { kind: 'ready', username };
      }
      return isTokenRejection(result.status) ? { kind: 'rejected' } : { kind: 'unavailable' };
    },

    async send(chatId, html) {
      const result = await call('sendMessage', {
        chat_id: chatId,
        text: html,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      });
      if (!result) return { kind: 'retry', error: 'network' };
      const { status, answer } = result;
      if (status === 200 && answer.ok === true) return { kind: 'sent' };

      const error = `http_${String(status)}`;
      if (status === 429) {
        const retryAfter = answer.parameters?.retry_after;
        return {
          kind: 'rate_limited',
          error,
          retryAfterSeconds: typeof retryAfter === 'number' && retryAfter > 0 ? retryAfter : 30,
        };
      }
      if (isTokenRejection(status)) return { kind: 'token_rejected', error };
      const description = typeof answer.description === 'string' ? answer.description : '';
      if (status === 403 || (status === 400 && /chat not found/i.test(description))) {
        return { kind: 'unreachable', error };
      }
      if (status >= 400 && status < 500) return { kind: 'failed', error };
      return { kind: 'retry', error };
    },
  };
}

// A well-formed but revoked token gives 401, a malformed one 404.
function isTokenRejection(status: number): boolean {
  return status === 401 || status === 404;
}

async function readAnswer(response: Response): Promise<ApiAnswer> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === 'object' ? (value as ApiAnswer) : {};
  } catch {
    return {};
  }
}

export function formatMessage(message: OutgoingMessage): string {
  const href = resolveUrl(message.url, message.app_url);
  const title = withoutLinks(shorten(message.title.trim(), 200));
  const reserved = title.length + '\n\n'.length + (href ? '\n\n'.length + LINK_TEXT.length : 0);
  const body = shorten(withoutLinks(message.body.trim()), MAX_MESSAGE_LENGTH - reserved);
  return [
    `<b>${escapeHtml(title)}</b>`,
    ...(body ? [escapeHtml(body)] : []),
    ...(href ? [`<a href="${escapeHtml(href)}">${LINK_TEXT}</a>`] : []),
  ].join('\n\n');
}

/** The only link in a message: a page of the app, never another site. */
export function resolveUrl(url: string | null, appUrl: string | null): string | null {
  if (!url || !appUrl) return null;
  try {
    const app = new URL(appUrl);
    const resolved = new URL(url, app);
    return app.protocol === 'https:' && resolved.origin === app.origin ? resolved.href : null;
  } catch {
    return null;
  }
}

// Invisible, and Telegram ends a link at it. It has to be this character: U+200C
// and U+200D may be part of a link, and U+2028 to U+202E are deleted.
const WORD_JOINER = '\u2060';

/**
 * Telegram makes links of its own out of bare domains, tg:// addresses,
 * @mentions, /commands, e-mail addresses and phone numbers, whatever the parse
 * mode. The text comes from a run that reads untrusted mails and web pages, so
 * every character such a link needs gets an invisible word joiner after it.
 * Based on match_urls() and its neighbours in TDLib's MessageEntity.cpp.
 */
export function withoutLinks(text: string): string {
  return (
    text
      // Only a space, a line break or the end is safe to leave alone, not "any
      // whitespace": Telegram deletes \r and U+2028, which would close the gap
      // again. Full-width variants are recognised but not rewritten, so "m²" and
      // "½" stay as they are. The "#" of a keycap emoji must stay untouched.
      .replace(/(?!#\uFE0F?\u20E3)[^\w ](?=[^ \n])/gu, (char) =>
        /[.@:/#$\u3002]/.test(char.normalize('NFKC')) ? char + WORD_JOINER : char,
      )
      // Phone numbers: seven or more digits with no letter between them.
      .replace(/\p{Nd}(?:[^\p{L}\p{Nd}\n]*\p{Nd}){6,}/gu, (digits) =>
        digits.replace(/\p{Nd}(?!$)/gu, `$&${WORD_JOINER}`),
      )
      // Crypto wallet addresses: 48 characters in a row.
      .replace(/[\w+-]{24}(?=[\w+-])/g, `$&${WORD_JOINER}`)
  );
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let cut = limit - 1;
  // Never leave half of a surrogate pair behind.
  if (/[\uD800-\uDBFF]/.test(text.charAt(cut - 1))) cut -= 1;
  const head = text.slice(0, cut);
  const boundary = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '));
  return `${(boundary > Math.max(0, cut - 100) ? head.slice(0, boundary) : head).trimEnd()}…`;
}
