import { sha256Hex } from '../_shared/encoding.ts';
import type { Op } from './handler.ts';
import {
  ApiError,
  type AgentContext,
  type Body,
  compact,
  oneOf,
  optionalText,
  rpc,
  text,
  textList,
} from './context.ts';

const ID = { max: 64 };
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_ADVICE_DAYS = 31;

export const householdOps: Record<string, Op> = {
  photo_requests: {
    async run(ctx) {
      const open = await rpc<Record<string, unknown>[] | null>(ctx, 'list_photo_requests');
      return { open: (open ?? []).map(compact) };
    },
  },

  photo_request: {
    needsRun: true,
    async run(ctx, body) {
      const items = body.items;
      if (!Array.isArray(items) || items.length === 0 || items.length > 40) {
        throw new ApiError(400, 'invalid', 'items must be a list of 1 to 40 requests');
      }
      const results = await rpc<Record<string, unknown>[]>(ctx, 'request_product_photos', {
        p_items: items.map((value) => {
          const item = (value ?? {}) as Body;
          return {
            id: ctx.deps.newId(),
            product_id: text(item, 'product_id', ID),
            reason: text(item, 'reason', { max: 300 }),
            shots: textList(item, 'shots', 5),
          };
        }),
      });
      return { results: results.map(compact) };
    },
  },

  photo_request_resolve: {
    needsRun: true,
    async run(ctx, body) {
      const status = await rpc<string>(ctx, 'resolve_photo_request', {
        p_id: text(body, 'request_id', ID),
        p_status: oneOf(body, 'status', ['done', 'dismissed'] as const),
      });
      return { status };
    },
  },

  notify: {
    needsRun: true,
    async run(ctx, body) {
      const kind = oneOf(body, 'kind', ['photo_request', 'attention', 'advice', 'info'] as const);
      const title = text(body, 'title', { max: 120 });
      const message = text(body, 'body', { max: 1500 });
      // A document that misled the agent must not get a link onto somebody's phone.
      const url = optionalText(body, 'url', {
        max: 500,
        pattern: /^\/(?![/\\])\S*$/,
        hint: 'A page of the app, for example /packaged-products',
      });
      if (/:\/\/|\bwww\.|\bt\.me\b/i.test(`${title}\n${message}`)) {
        throw new ApiError(400, 'invalid', 'A notification may not contain links', 'Remove them.');
      }
      // Without a key a repeated call would send the message twice.
      const key =
        optionalText(body, 'dedupe_key', { max: 200 }) ??
        `agent:${kind}:${(await sha256Hex(`${title}\n${message}`)).slice(0, 32)}`;
      await rpc(ctx, 'consume_agent_quota', { p_kind: 'notifications' });
      const id = await rpc<string | null>(ctx, 'enqueue_notification', {
        p_kind: kind,
        p_title: title,
        p_body: message,
        p_url: url,
        p_dedupe_key: key,
      });
      return id == null ? { status: 'already_sent' } : { status: 'queued', notification_id: id };
    },
  },

  shopping_list: {
    async run(ctx) {
      return { overview: await rpc(ctx, 'shopping_list_overview') };
    },
  },

  save_advice: {
    needsRun: true,
    run: saveAdvice,
  },
};

async function saveAdvice(ctx: AgentContext, body: Body): Promise<object> {
  const advice = text(body, 'body', { max: 4000 });
  const validUntil = text(body, 'valid_until', { max: 40 });
  const until = Date.parse(validUntil);
  const now = Date.now();
  if (Number.isNaN(until) || until <= now || until > now + MAX_ADVICE_DAYS * 86_400_000) {
    throw new ApiError(
      400,
      'invalid',
      `valid_until must be a moment within the next ${String(MAX_ADVICE_DAYS)} days`,
      'ISO 8601 with a time zone, for example 2026-12-31T20:00:00+01:00.',
    );
  }
  const items = adviceItems(body.items ?? []);
  const id =
    optionalText(body, 'advice_id', { max: 26, pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/ }) ??
    (await stableId(`${advice}\n${String(until)}\n${JSON.stringify(items)}`));
  await rpc(ctx, 'consume_agent_quota', { p_kind: 'advice' });
  await rpc(ctx, 'save_shopping_advice', {
    p_id: id,
    p_body: advice,
    p_valid_until: new Date(until).toISOString(),
    p_items: items,
  });
  return { advice_id: id, status: 'saved' };
}

/** The shape the shopping page reads; an entry of another shape would silently not show. */
function adviceItems(value: unknown): Record<string, string>[] {
  const hint = '[{"text": "…", "item_id": "…", "store": "…"}]: item_id and store are optional';
  if (!Array.isArray(value) || value.length > 100) {
    throw new ApiError(400, 'invalid', 'items must be a list of at most 100 entries', hint);
  }
  const items = value.map((entry) => {
    const item = (entry && typeof entry === 'object' ? entry : {}) as Body;
    return compact({
      text: text(item, 'text', { max: 500, hint }),
      item_id: optionalText(item, 'item_id', ID),
      store: optionalText(item, 'store', { max: 120 }),
    }) as Record<string, string>;
  });
  // The limit of shopping_advice.items.
  if (JSON.stringify(items).length > 18_000) {
    throw new ApiError(400, 'invalid', 'items are too long together', 'Shorten the texts.');
  }
  return items;
}

/** An id in ULID form derived from the content, so repeating the call writes the same row. */
async function stableId(seed: string): Promise<string> {
  const hash = await sha256Hex(seed);
  let id = '0';
  for (let index = 0; index < 25; index += 1) {
    id += ALPHABET[parseInt(hash.slice(index * 2, index * 2 + 2), 16) % 32];
  }
  return id;
}
