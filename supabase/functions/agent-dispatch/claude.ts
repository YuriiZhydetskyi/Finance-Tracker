// Starts one run of the owner's Claude cloud scheduled task. Runtime-portable.
// https://platform.claude.com/docs/en/api/claude-code/routines-fire
//
// Each accepted request creates a new session and there is no idempotency key,
// so every answer is sorted by one question: could a session exist now?

const REQUEST_TIMEOUT_MS = 30_000;
const API_VERSION = '2023-06-01';
// Pins the request and response shapes: breaking changes get a new dated header.
const BETA_VERSION = 'experimental-cc-routine-2026-04-01';

export type FireOutcome = {
  kind: 'started' | 'failed' | 'rejected' | 'unknown';
  httpStatus: number | null;
  sessionUrl: string | null;
  error: string | null;
  retryAfterSeconds: number | null;
};

export type ClaudeTrigger = { fire: (text: string) => Promise<FireOutcome> };

/** The token may only ever be sent to Anthropic, whatever the URL secret says. */
export function isClaudeFireUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.host === 'api.anthropic.com' && !url.username;
  } catch {
    return false;
  }
}

export function createClaudeTrigger(options: {
  url: string;
  token: string;
  fetch: typeof fetch;
}): ClaudeTrigger {
  return {
    async fire(text) {
      let response: Response;
      try {
        response = await options.fetch(options.url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${options.token}`,
            'Content-Type': 'application/json',
            'anthropic-version': API_VERSION,
            'anthropic-beta': BETA_VERSION,
          },
          body: JSON.stringify({ text }),
          redirect: 'error',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        return outcome('unknown', null, { error: 'network' });
      }

      const body = await readBody(response);
      if (response.ok) {
        return outcome('started', response.status, { sessionUrl: sessionUrl(body) });
      }
      return outcome(classifyFailure(response.status), response.status, {
        error: errorType(body),
        retryAfterSeconds: retryAfterSeconds(response.headers.get('Retry-After')),
      });
    },
  };
}

function classifyFailure(status: number): FireOutcome['kind'] {
  // Turned away before any work: hourly limit, subscription limit, overload.
  if (status === 429 || status === 503 || status === 529) return 'failed';
  // Paused task, wrong token, deleted task: the same request cannot succeed.
  if (status >= 400 && status < 500 && status !== 408) return 'rejected';
  return 'unknown';
}

function outcome(
  kind: FireOutcome['kind'],
  httpStatus: number | null,
  details: Partial<FireOutcome>,
): FireOutcome {
  return { kind, httpStatus, sessionUrl: null, error: null, retryAfterSeconds: null, ...details };
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function sessionUrl(body: Record<string, unknown>): string | null {
  const url = body.claude_code_session_url;
  return typeof url === 'string' && url.startsWith('https://claude.ai/') ? url : null;
}

function errorType(body: Record<string, unknown>): string | null {
  const error = body.error as { type?: unknown } | undefined;
  return typeof error?.type === 'string' && /^[a-z_]{1,64}$/.test(error.type) ? error.type : null;
}

function retryAfterSeconds(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

const REASON_TEXT: Record<string, string> = {
  receipt_awaiting_recognition: 'receipts waiting for recognition',
  packaging_photo: 'new files with product labels',
  receipt_without_cards: 'new receipts with products that have no card',
  still_waiting: 'files that an earlier run left waiting',
};

/** Only reason codes and counts leave the database; the run reads the rest through agent-api. */
export function wakeupText(wakeup: { id: string; reasons: Record<string, number> }): string {
  const lines = Object.entries(wakeup.reasons).map(
    ([reason, count]) => `- ${REASON_TEXT[reason] ?? reason}: ${String(count)}`,
  );
  return [
    `Finance Tracker wake-up ${wakeup.id}`,
    ...lines,
    'Read the details through agent-api.',
  ].join('\n');
}
