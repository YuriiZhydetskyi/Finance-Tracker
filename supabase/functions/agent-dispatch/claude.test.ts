import { describe, expect, it, vi } from 'vitest';
import { createClaudeTrigger, isClaudeFireUrl, wakeupText } from './claude.ts';

const URL_SECRET = 'https://api.anthropic.com/v1/claude_code/routines/trig_test/fire';

function trigger(respond: () => Promise<Response>) {
  const fetchMock = vi.fn((_input: string | URL | Request, _init?: RequestInit) => respond());
  return {
    fetchMock,
    claude: createClaudeTrigger({ url: URL_SECRET, token: 'fire-token', fetch: fetchMock }),
  };
}

const answer =
  (status: number, body: unknown, headers: Record<string, string> = {}) =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers }));

describe('createClaudeTrigger', () => {
  it('posts the text with the token and the version headers', async () => {
    const { claude, fetchMock } = trigger(
      answer(200, {
        type: 'routine_fire',
        claude_code_session_id: 'session_1',
        claude_code_session_url: 'https://claude.ai/code/session_1',
      }),
    );
    expect(await claude.fire('hello')).toEqual({
      kind: 'started',
      httpStatus: 200,
      sessionUrl: 'https://claude.ai/code/session_1',
      error: null,
      retryAfterSeconds: null,
    });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(URL_SECRET);
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer fire-token',
      'anthropic-version': '2023-06-01',
    });
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toEqual({ text: 'hello' });
  });

  it('counts an unreadable success as started, and stores no foreign link', async () => {
    expect(await trigger(answer(200, 'nonsense')).claude.fire('x')).toMatchObject({
      kind: 'started',
      sessionUrl: null,
    });
    expect(
      await trigger(answer(200, { claude_code_session_url: 'https://evil.example/' })).claude.fire(
        'x',
      ),
    ).toMatchObject({ kind: 'started', sessionUrl: null });
  });

  it.each([
    [429, 'failed'],
    [503, 'failed'],
    [529, 'failed'],
    [400, 'rejected'],
    [401, 'rejected'],
    [403, 'rejected'],
    [404, 'rejected'],
    [408, 'unknown'],
    [500, 'unknown'],
    [502, 'unknown'],
    [504, 'unknown'],
  ])('sorts HTTP %i as %s', async (status, kind) => {
    const { claude } = trigger(
      answer(status, { type: 'error', error: { type: 'some_error', message: 'secret detail' } }),
    );
    expect(await claude.fire('x')).toMatchObject({ kind, httpStatus: status, error: 'some_error' });
  });

  it('reads Retry-After as seconds and as a date', async () => {
    const seconds = trigger(answer(429, {}, { 'Retry-After': '1800' }));
    expect((await seconds.claude.fire('x')).retryAfterSeconds).toBe(1800);
    const date = trigger(
      answer(429, {}, { 'Retry-After': new Date(Date.now() + 600_000).toUTCString() }),
    );
    const wait = (await date.claude.fire('x')).retryAfterSeconds ?? 0;
    expect(wait).toBeGreaterThan(590);
    expect(wait).toBeLessThanOrEqual(600);
  });

  it('does not know the outcome of a broken connection', async () => {
    const { claude } = trigger(() => Promise.reject(new TypeError('fetch failed')));
    expect(await claude.fire('x')).toMatchObject({ kind: 'unknown', error: 'network' });
  });
});

describe('isClaudeFireUrl', () => {
  it('accepts only Anthropic over https', () => {
    expect(isClaudeFireUrl(URL_SECRET)).toBe(true);
    for (const url of [
      'http://api.anthropic.com/fire',
      'https://api.anthropic.com.evil.example/fire',
      'https://api.anthropic.com@evil.example/fire',
      'not a url',
    ]) {
      expect(isClaudeFireUrl(url)).toBe(false);
    }
  });
});

describe('wakeupText', () => {
  it('carries reasons and counts only', () => {
    expect(wakeupText({ id: 'w1', reasons: { still_waiting: 3, manual_request: 1 } })).toBe(
      'Finance Tracker wake-up w1\n' +
        '- files that an earlier run left waiting: 3\n' +
        '- manual_request: 1\n' +
        'Read the details through agent-api.',
    );
  });
});
