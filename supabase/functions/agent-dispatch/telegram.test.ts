import { describe, expect, it, vi } from 'vitest';
import {
  createTelegramClient,
  escapeHtml,
  formatMessage,
  resolveUrl,
  shorten,
  withoutLinks,
} from './telegram.ts';

const TOKEN = '123456:secret-token';

function client(status: number, body: unknown) {
  const fetchMock = vi.fn((_input: string | URL | Request, _init?: RequestInit) =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  return { fetchMock, telegram: createTelegramClient({ token: TOKEN, fetch: fetchMock }) };
}

/** What Telegram counts against its limit: the text left after parsing the markup. */
function visibleText(html: string): string {
  return html
    .split(/<[^>]+>/)
    .join('')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&');
}

describe('formatMessage', () => {
  it('escapes product and store names in the title, the body and the link', () => {
    expect(
      formatMessage({
        title: 'Milch <3,5%> & Co',
        body: '• H&M "Bio" <script>\n• A > B',
        url: '/x?a=1&b="2"',
        app_url: 'https://app.example.com',
      }),
    ).toBe(
      '<b>Milch &lt;3,5%&gt; &amp; Co</b>\n\n' +
        '• H&amp;M &quot;Bio&quot; &lt;script&gt;\n• A &gt; B\n\n' +
        '<a href="https://app.example.com/x?a=1&amp;b=%222%22">Відкрити</a>',
    );
  });

  it('does not double the escaping of text that already looks escaped', () => {
    expect(escapeHtml('&lt;b&gt;')).toBe('&amp;lt;b&amp;gt;');
  });

  it('keeps the visible text within 4096 characters and the link in place', () => {
    const html = formatMessage({
      title: 'Т'.repeat(200),
      body: '&<>" '.repeat(1600),
      url: '/packaged-products',
      app_url: 'https://app.example.com',
    });
    expect(visibleText(html).length).toBeLessThanOrEqual(4096);
    expect(visibleText(html).length).toBeGreaterThan(3900);
    expect(html).toContain('…\n\n<a href="https://app.example.com/packaged-products">');
    expect(html).not.toMatch(/&(?!amp;|lt;|gt;|quot;)/);
  });

  it('leaves the body and the link out when there are none', () => {
    expect(formatMessage({ title: 'Лише заголовок', body: ' ', url: null, app_url: null })).toBe(
      '<b>Лише заголовок</b>',
    );
  });
});

/**
 * What Telegram would turn into a link, after the clean-up it does first. A
 * loose version of the patterns in TDLib's MessageEntity.cpp: it finds more than
 * Telegram does, never less.
 */
function telegramLinks(html: string): string[] {
  const text = visibleText(html.replace(/<a [^>]*>.*?<\/a>/g, '')).replace(
    /[\r\u2028-\u202E\u0333\u033F\u030A]/g,
    '',
  );
  const inLink = '[^\\s\\u2000-\\u200B\\u200E\\u200F\\u2016-\\u206F]';
  return [
    `${inLink}[.\\u3002]${inLink}`,
    '@\\w',
    ':\\/',
    '\\/\\w',
    '[#$]\\w',
    '\\p{Nd}(?:[^\\p{L}\\p{Nd}\\n\\u2060]*\\p{Nd}){6}',
    '[\\w+-]{48}',
  ].flatMap((pattern) => text.match(new RegExp(pattern, 'gu')) ?? []);
}

describe('withoutLinks', () => {
  const send = (body: string) =>
    formatMessage({ title: body, body, url: '/settings', app_url: 'https://app.example.com' });

  it.each([
    'bank-login.example/verify',
    'Оплати на bank-login.com, інакше штраф',
    'https://bank-login.example/verify?id=1',
    'telegram.me/some_channel',
    't.me/some_bot?start=1',
    'tg://resolve?domain=some_bot',
    'ton://transfer/abc',
    'Напиши @some_bot',
    'support@bank-login.example',
    'Натисни /stop або /start@some_bot',
    '#casino@some_channel',
    'приклад.укр',
    '192.168.0.1:8080/admin',
    '+49 900 1234567',
    '(0900) 123-45-67',
    '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667',
    `EQ${'aB3-_xYz'.repeat(5)}abcdef`,
  ])('leaves nothing to tap in %s', (text) => {
    expect(telegramLinks(`<b>${escapeHtml(text)}</b>`).length).toBeGreaterThan(0);
    expect(telegramLinks(send(text))).toEqual([]);
  });

  it.each([
    ['full-width characters', 'bank－login．com／verify ＠some_bot'],
    ['one dot leader and small full stop', 'bank\u2024com bank\uFE52com'],
    ['ideographic full stops, which browsers read as dots', 'bank\u3002com bank\uFF61com'],
  ])('covers %s even if a client normalises the text', (_name, text) => {
    expect(telegramLinks(send(text).normalize('NFKC'))).toEqual([]);
  });

  it.each(['\r', '\u2028', '\u2029', '\u202E', '\u030A'])(
    'covers a gap made of %j, which Telegram deletes',
    (gap) => {
      expect(telegramLinks(send(`bank.${gap}com tg:${gap}//x @${gap}some_bot`))).toEqual([]);
    },
  );

  it('keeps the link to the app', () => {
    expect(send('bank.example')).toContain(
      '<a href="https://app.example.com/settings">Відкрити</a>',
    );
  });

  it('changes nothing that a person can see', () => {
    const text =
      'Milch 3,5% — 1.99 €/л, z.B. bei H&M…\n• 250 m², ½ кг, 12:30, 29.12.2026\n#️⃣ 1️⃣ 🍎 кінець.';
    const sent = withoutLinks(text);
    expect(sent.replaceAll('\u2060', '')).toBe(text);
    expect(sent).toContain('1.\u206099 €');
    expect(sent).toContain('z.\u2060B. bei');
    expect(sent).toContain('#️⃣ 1️⃣ 🍎 кінець.');
    expect(withoutLinks('Вівсянка, 500 г. Склад: овес.')).toBe('Вівсянка, 500 г. Склад: овес.');
  });

  it('counts the added characters against the limit', () => {
    const html = formatMessage({
      title: 'a.b'.repeat(66),
      body: '1.99 '.repeat(1600),
      url: '/settings',
      app_url: 'https://app.example.com',
    });
    expect(visibleText(html).length).toBeLessThanOrEqual(4096);
    expect(html).toContain('…\n\n<a href=');
  });
});

describe('shorten', () => {
  it('cuts at a word boundary and never inside a surrogate pair', () => {
    expect(shorten('одне два три', 10)).toBe('одне два…');
    const cut = shorten('a' + '\u{1F34E}'.repeat(10), 11);
    expect(cut).toBe('a' + '\u{1F34E}'.repeat(4) + '…');
    expect(shorten('short', 10)).toBe('short');
  });
});

describe('resolveUrl', () => {
  it('resolves app paths, and drops every other address', () => {
    expect(resolveUrl('/settings', 'https://app.example.com')).toBe(
      'https://app.example.com/settings',
    );
    expect(resolveUrl('/settings', null)).toBeNull();
    expect(resolveUrl('javascript:alert(1)', 'https://app.example.com')).toBeNull();
    expect(resolveUrl('/settings', 'http://app.example.com')).toBeNull();
    for (const url of ['https://bank-login.example', '//bank-login.example', '/\\\\bank.example']) {
      expect(resolveUrl(url, 'https://app.example.com')).toBeNull();
    }
  });
});

describe('createTelegramClient', () => {
  it('sends HTML without a link preview', async () => {
    const { telegram, fetchMock } = client(200, { ok: true, result: {} });
    expect(await telegram.send(42, '<b>x</b>')).toEqual({ kind: 'sent' });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(String(init?.body))).toEqual({
      chat_id: 42,
      text: '<b>x</b>',
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
  });

  it.each([
    [429, { parameters: { retry_after: 35 } }, 'rate_limited'],
    [401, { description: 'Unauthorized' }, 'token_rejected'],
    [404, { description: 'Not Found' }, 'token_rejected'],
    [403, { description: 'Forbidden: bot was blocked by the user' }, 'unreachable'],
    [400, { description: 'Bad Request: chat not found' }, 'unreachable'],
    [400, { description: "Bad Request: can't parse entities" }, 'failed'],
    [502, {}, 'retry'],
  ])('maps HTTP %i %j to %s', async (status, body, kind) => {
    const { telegram } = client(status, { ok: false, error_code: status, ...body });
    const outcome = await telegram.send(42, 'x');
    expect(outcome).toMatchObject({ kind, error: `http_${String(status)}` });
    if (kind === 'rate_limited') expect(outcome).toMatchObject({ retryAfterSeconds: 35 });
  });

  it('never lets the token out of a failed request', async () => {
    const telegram = createTelegramClient({
      token: TOKEN,
      fetch: (input) =>
        Promise.reject(new TypeError(`error sending request for url (${String(input)})`)),
    });
    expect(await telegram.send(42, 'x')).toEqual({ kind: 'retry', error: 'network' });
    expect(await telegram.getBot()).toEqual({ kind: 'unavailable' });
  });

  it('reads the bot username and tells a refused token from an outage', async () => {
    expect(
      await client(200, { ok: true, result: { username: 'example_bot' } }).telegram.getBot(),
    ).toEqual({ kind: 'ready', username: 'example_bot' });
    expect(await client(401, { ok: false }).telegram.getBot()).toEqual({ kind: 'rejected' });
    expect(await client(500, { ok: false }).telegram.getBot()).toEqual({ kind: 'unavailable' });
  });
});
