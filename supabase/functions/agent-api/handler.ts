// HTTP entry of the agent door (ADR-0037).
// Runtime-portable: no Deno globals here (those live in index.ts and config.ts).
//
// The caller is an unattended Claude run holding one `fta_` token, whose SHA-256
// hash is the only copy the database keeps. The token reaches the ops listed below
// and nothing else; the daily caps and the "never overwrite, never delete" rules are
// enforced by the RPCs behind them (20261229110000_agent_api.sql).

import { sha256Hex } from '../_shared/encoding.ts';
import { ApiError, type AgentContext, type AgentDeps, type Body, rpc } from './context.ts';
import { cardOps } from './cards.ts';
import { householdOps } from './household.ts';
import { receiptOps } from './receipts.ts';
import { runOps } from './runs.ts';

export type Op = {
  /** Writes need the run opened by start_run, so two runs never work side by side. */
  needsRun?: boolean | ((body: Body) => boolean);
  /** `start_run` must see whether an older run is alive, so it does not count as a sign of life. */
  heartbeat?: false;
  /** An object is answered as JSON; a Response is a stored file. */
  run: (ctx: AgentContext, body: Body) => Promise<object>;
};

export const OPS: Record<string, Op> = { ...runOps, ...receiptOps, ...cardOps, ...householdOps };

const TOKEN_PATTERN = /^Bearer (fta_[A-Za-z0-9_-]{43})$/;
const MAX_REQUEST_BYTES = 1_400_000;
/** 4 MB of photo as base64, plus the envelope. */
const MAX_PHOTO_REQUEST_BYTES = 5_700_000;

export function createHandler(deps: AgentDeps): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    let op = '';
    try {
      if (request.method !== 'POST') {
        throw new ApiError(405, 'method_not_allowed', 'Only POST is accepted');
      }
      const token = TOKEN_PATTERN.exec(request.headers.get('Authorization') ?? '')?.[1];
      if (!token) throw unauthorized();
      if (Number(request.headers.get('Content-Length') ?? '0') > MAX_PHOTO_REQUEST_BYTES) {
        throw tooLarge();
      }

      const body = await readJson(request);
      op = typeof body.op === 'string' ? body.op : '';
      const entry = Object.hasOwn(OPS, op) ? OPS[op] : undefined;
      const ctx = await authenticate(deps, token, entry?.heartbeat !== false);
      if (!entry) {
        throw new ApiError(
          400,
          'unknown_op',
          `Unknown op "${op.slice(0, 40)}"`,
          `Known ops: ${Object.keys(OPS).join(', ')}`,
        );
      }
      const needsRun =
        typeof entry.needsRun === 'function' ? entry.needsRun(body) : (entry.needsRun ?? false);
      if (needsRun && !ctx.run_id) {
        throw new ApiError(
          409,
          'no_run',
          'This op writes, and there is no unfinished run',
          'Start one first: start_run (node tools/agent/ft.mjs start).',
        );
      }
      const result = await entry.run(ctx, body);
      return result instanceof Response ? result : json({ ok: true, ...result });
    } catch (error) {
      if (error instanceof ApiError) {
        return json(
          {
            ok: false,
            error: {
              code: error.code,
              message: error.message,
              ...(error.next ? { next: error.next } : {}),
              ...error.details,
            },
          },
          error.status,
        );
      }
      deps.log.error('agent-api failed', op, error instanceof Error ? error.message : '');
      return json(
        {
          ok: false,
          error: {
            code: 'internal',
            message: 'Internal error',
            next: 'Retry once. Every write is safe to repeat. If it fails again, skip this item.',
          },
        },
        500,
      );
    }
  };
}

async function authenticate(
  deps: AgentDeps,
  token: string,
  heartbeat: boolean,
): Promise<AgentContext> {
  const found = await rpc<{ id: string; owner_email: string; run_id: string | null }[] | null>(
    { deps },
    'authenticate_agent_token',
    { p_token_hash: await sha256Hex(token), p_heartbeat: heartbeat },
  );
  const row = found?.[0];
  if (!row) throw unauthorized();
  return { deps, token_id: row.id, owner_email: row.owner_email, run_id: row.run_id };
}

async function readJson(request: Request): Promise<Body> {
  const raw = await request.text();
  if (raw.length > MAX_PHOTO_REQUEST_BYTES) throw tooLarge();
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    value = null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'invalid', 'The body must be a JSON object with "op"');
  }
  const body = value as Body;
  if (raw.length > MAX_REQUEST_BYTES && body.op !== 'card_photo') throw tooLarge();
  return body;
}

function unauthorized(): ApiError {
  return new ApiError(
    401,
    'unauthorized',
    'The agent token is missing, wrong or revoked',
    'Stop here. The owner creates a token in the app and stores it as a network secret of the cloud environment (Bearer, for this host) or, on an own computer, in FT_AGENT_TOKEN.',
  );
}

function tooLarge(): ApiError {
  return new ApiError(413, 'too_large', 'The request is too large', 'Send a smaller file (4 MB).');
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
