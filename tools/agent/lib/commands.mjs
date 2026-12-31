// Every command with its own help text: `ft help` is printed from this table.

import { readFile } from 'node:fs/promises';
import { newRunId } from './api.mjs';
import { CliError } from './errors.mjs';

export const GROUPS = {
  'The run': 'run',
  Receipts: 'receipts',
  'Products and cards': 'cards',
  'Photos of labels': 'photos',
  'The household': 'household',
};

const text = { type: 'string' };
const flag = { type: 'boolean' };
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

const number = (options, key, fallback) => {
  if (options[key] == null) return fallback;
  const value = Number(options[key]);
  if (!Number.isInteger(value) || value < 0) {
    throw new CliError('usage', `--${key} must be a whole number`);
  }
  return value;
};
const list = (value) =>
  (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
const today = () => new Date().toISOString().slice(0, 10);

async function textOption(io, options, key) {
  if (options[`${key}-file`] != null) return (await io.readText(options[`${key}-file`])).trim();
  if (options[key] != null) return options[key];
  throw new CliError('usage', `Give --${key} "…" or --${key}-file <path>`);
}

/** The same file the Edge Function runs, so passing here means passing there. */
async function localCheck(receipt, { reference, mailText } = {}) {
  const { checkReceipt } = await import(
    new URL('../../../supabase/functions/agent-api/receipt-check.ts', import.meta.url).href
  ).catch((error) => {
    throw new CliError(
      'runtime',
      `The receipt check cannot be loaded: ${error.message}`,
      'It needs Node 22.6 or newer: PATH=/opt/node24/bin:$PATH node tools/agent/ft.mjs …',
    );
  });
  return checkReceipt(receipt, {
    ...(mailText == null ? {} : { mailText }),
    ...(reference
      ? {
          vocabulary: {
            categories: reference.categories ?? [],
            families: Object.keys(reference.families ?? {}),
            variants: Object.values(reference.variants_by_family ?? {}).flatMap(Object.keys),
          },
        }
      : {}),
  });
}

async function downloadAll(io, op, files, directory) {
  const saved = [];
  let failed = 0;
  for (const file of files) {
    try {
      saved.push({ ...file, path: await io.api.download(op, file.file_id, directory) });
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      failed += 1;
      saved.push({ ...file, error: error.message });
    }
  }
  return { files: saved, ...(failed > 0 ? { failed } : {}) };
}

export const COMMANDS = {
  start: {
    group: 'run',
    usage: '[--trigger "why"]',
    summary: 'Open a run and see what waits. {"busy": true} (exit code 3): stop at once.',
    options: { trigger: text },
    run: ({ api, options }) =>
      // Named here, so a retry after a lost reply opens the same run.
      api.call('start_run', { run_id: newRunId(), trigger: options.trigger }),
  },
  work: {
    group: 'run',
    usage: '',
    summary: 'The counters again: what is left to do and what is left of today’s limits.',
    run: ({ api }) => api.call('work'),
  },
  heartbeat: {
    group: 'run',
    usage: '',
    summary: 'Keep the run alive while reading for long. Any other command does the same.',
    notes: ['A run without a command for 30 minutes is taken over by the next one.'],
    run: ({ api }) => api.call('heartbeat'),
  },
  finish: {
    group: 'run',
    usage: '--summary "…" | --summary-file <path>',
    summary: 'Close the run. The summary (Ukrainian, a few sentences) is what the owner reads.',
    options: { summary: text, 'summary-file': text },
    run: async (io) =>
      io.api.call('finish_run', { summary: await textOption(io, io.options, 'summary') }),
  },

  'receipts list': {
    group: 'receipts',
    usage: '[--limit 50]',
    summary: 'Documents waiting for recognition, oldest first.',
    options: { limit: text },
    run: ({ api, options }) => api.call('receipts', { limit: number(options, 'limit') }),
  },
  'receipts next': {
    group: 'receipts',
    usage: '--out <dir> [--limit 5]',
    summary: 'Download the oldest waiting documents and print where they are.',
    notes: ['A submitted or rejected document stops waiting, so the next call brings new ones.'],
    options: { out: text, limit: text },
    required: ['out'],
    run: async (io) => {
      const { files } = await io.api.call('receipts', { limit: number(io.options, 'limit', 5) });
      return downloadAll(io, 'receipt_download', files, io.options.out);
    },
  },
  'receipts get': {
    group: 'receipts',
    usage: '<file_id> --out <dir> [--with-json]',
    summary: 'Download one document again; --with-json also prints the JSON submitted earlier.',
    options: { out: text, 'with-json': flag },
    required: ['out'],
    positionals: [1, 1],
    run: async ({ api, args, options }) => {
      const file = await api.call('receipt_file', {
        file_id: args[0],
        with_json: options['with-json'] === true,
      });
      return { ...file, path: await api.download('receipt_download', args[0], options.out) };
    },
  },
  'receipts check': {
    group: 'receipts',
    usage: '<receipt.json> [--reference <reference.json>] [--mail <mail.txt>]',
    summary: 'Check sums, evidence and dates without sending anything.',
    notes: [
      'The file from "ft reference --out" adds the check of categories and families.',
      '--mail: the downloaded text of an Amazon order mail, which needs no evidence per row.',
    ],
    options: { reference: text, mail: text },
    positionals: [1, 1],
    run: async (io) => {
      const reference = io.options.reference ? await io.readJson(io.options.reference) : null;
      const mailText = io.options.mail ? await io.readText(io.options.mail) : null;
      const { ok, ...check } = await localCheck(await io.readJson(io.args[0]), {
        reference,
        mailText,
      });
      return { adds_up: ok, ...check, ...(ok ? {} : { failed: check.problems.length }) };
    },
  },
  'receipts submit': {
    group: 'receipts',
    usage: '<file_id> <receipt.json> [--for-review]',
    summary: 'Check the JSON and hand it to the import. Nothing is sent while it does not add up.',
    notes: [
      '--for-review sends a JSON that does not add up: the receipt then waits for the owner with',
      'everything you read. Only when the printed document itself does not add up or is damaged.',
    ],
    options: { 'for-review': flag },
    positionals: [2, 2],
    run: async (io) => {
      const receipt = await io.readJson(io.args[1]);
      const forReview = io.options['for-review'] === true;
      if (!forReview) {
        const check = await localCheck(receipt);
        if (!check.ok) {
          throw new CliError(
            'receipt_does_not_add_up',
            'Not sent: the receipt would be refused by the import',
            'Read the document again and correct the rows. Never add a balancing row.',
            { problems: check.problems, warnings: check.warnings },
          );
        }
      }
      return io.api.call('receipt_submit', {
        file_id: io.args[0],
        receipt,
        ...(forReview ? { for_review: true } : {}),
      });
    },
  },
  'receipts reject': {
    group: 'receipts',
    usage: '<file_id> --kind not_receipt|uncertain --message "…"',
    summary: 'Not a receipt, or not readable: leave it to the owner with a reason in Ukrainian.',
    options: { kind: text, message: text },
    required: ['kind', 'message'],
    positionals: [1, 1],
    run: ({ api, args, options }) => api.call('receipt_reject', { file_id: args[0], ...options }),
  },
  'receipts status': {
    group: 'receipts',
    usage: '<file_id> [<file_id> …]',
    summary: 'What became of submitted documents. "saved" carries the receipt_id.',
    notes: ['The import takes one document every 30 seconds.'],
    positionals: [1, 100],
    run: ({ api, args }) => api.call('receipt_status', { file_ids: args }),
  },
  attention: {
    group: 'receipts',
    usage: '[--limit 50]',
    summary: 'Documents of yours that the import refused, and how many others wait for the owner.',
    notes: ['for_owner is only a count by reason: those documents are not open to you.'],
    options: { limit: text },
    run: ({ api, options }) => api.call('attention', { limit: number(options, 'limit') }),
  },
  reference: {
    group: 'receipts',
    usage: '[--out <reference.json>]',
    summary:
      'Categories, known stores, product families and variants. Search the file, it is long.',
    options: { out: text },
    run: async (io) => {
      const reference = await io.api.call('reference');
      if (!io.options.out) return reference;
      await io.writeJson(io.options.out, reference);
      return {
        path: io.options.out,
        categories: reference.categories,
        stores: reference.stores,
        families_count: Object.keys(reference.families).length,
      };
    },
  },

  products: {
    group: 'cards',
    usage:
      '[--receipt <id>] [--store <name>] [--query <text>] [--since YYYY-MM-DD] [--todo lookup|photo] [--limit 30] [--offset 0]',
    summary: 'Bought products without a card: newest purchase first, then the most often bought.',
    notes: [
      '--todo lookup: only what nobody has searched for yet.',
      '--todo photo: searched without success and not asked for yet, while its store has room.',
      'lookups and photo_request show what was tried already; the note of an ambiguous one lists candidates.',
    ],
    options: {
      receipt: text,
      store: text,
      query: text,
      since: text,
      todo: text,
      limit: text,
      offset: text,
    },
    run: ({ api, options }) =>
      api.call('products', {
        receipt_id: options.receipt,
        store: options.store,
        query: options.query,
        since: options.since,
        todo: options.todo,
        limit: number(options, 'limit'),
        offset: number(options, 'offset'),
      }),
  },
  lookup: {
    group: 'cards',
    usage:
      '<product_id> --source <site> --outcome found|not_found|ambiguous|blocked|error|not_needed [--query …] [--url …] [--note …]',
    summary: 'Remember where a product was searched, so nobody searches there again.',
    notes: [
      'A web card logs "found" itself for the products it links.',
      'not_needed (--source none): no card and no photo for it, ever. It leaves every --todo list.',
      'ambiguous: only when the possible products have no source. Several with a source: "cards group".',
    ],
    options: { source: text, outcome: text, query: text, url: text, note: text },
    required: ['source', 'outcome'],
    positionals: [1, 1],
    run: ({ api, args, options }) =>
      api.call('lookups', { entries: [{ product_id: args[0], ...options }] }),
  },
  lookups: {
    group: 'cards',
    usage: '<lookups.json>',
    summary: 'The same for many: a list of {product_id, source, outcome, query, url, note}.',
    positionals: [1, 1],
    run: async (io) => io.api.call('lookups', { entries: await io.readJson(io.args[0]) }),
  },
  'cards search': {
    group: 'cards',
    usage: '[<words>] [--barcode <digits>] [--family <id>] [--batch <tag>] [--limit 20]',
    summary:
      'Existing cards. Search before saving: a second card of one product is the worst result.',
    options: { barcode: text, family: text, batch: text, limit: text },
    positionals: [0, 10],
    run: ({ api, args, options }) =>
      api.call('cards', {
        query: args.join(' '),
        barcode: options.barcode,
        product_family_id: options.family,
        batch: options.batch,
        limit: number(options, 'limit'),
      }),
  },
  'cards get': {
    group: 'cards',
    usage: '<card_id>',
    summary: 'One card with all its fields.',
    positionals: [1, 1],
    run: ({ api, args }) => api.call('card', { card_id: args[0] }),
  },
  'cards save': {
    group: 'cards',
    usage:
      '<card.json> --source web|label [--batch <tag>] [--link <product_id,…>] [--card <card_id>] [--new-card] [--dry-run]',
    summary: 'Create a card, or fill the empty fields of an existing one, and link store products.',
    notes: [
      'A card with the same barcode (or, without barcodes, the same name) is completed, not repeated.',
      'Values already on a card stay; "kept" lists where yours differ.',
      'The file may also be a list: [{"card": {…}, "link": ["…"], "card_id": "…"}, …].',
      'The default batch is <source>-<today>. --dry-run shows the result and saves nothing.',
    ],
    options: {
      source: text,
      batch: text,
      link: text,
      card: text,
      'new-card': flag,
      'dry-run': flag,
    },
    required: ['source'],
    positionals: [1, 1],
    run: async (io) => {
      const content = await io.readJson(io.args[0]);
      const { options } = io;
      const send = (entry) =>
        io.api.call('card_save', {
          card: entry?.card,
          source: options.source,
          batch: options.batch ?? `${options.source}-${today()}`,
          link_product_ids: entry?.link ?? [],
          ...(entry?.card_id ? { card_id: entry.card_id } : {}),
          ...(entry?.new_card ? { new_card: true } : {}),
          ...(options['dry-run'] ? { dry_run: true } : {}),
        });
      if (!Array.isArray(content)) {
        return send({
          card: content,
          link: list(options.link),
          card_id: options.card,
          new_card: options['new-card'],
        });
      }
      const results = [];
      let failed = 0;
      for (const entry of content) {
        try {
          results.push(await send(entry));
        } catch (error) {
          if (!(error instanceof CliError)) throw error;
          failed += 1;
          results.push({
            name: entry?.card?.name,
            error: { code: error.code, message: error.message, next: error.next, ...error.details },
          });
          if (['daily_limit', 'no_run', 'unauthorized'].includes(error.code)) break;
        }
      }
      return { results, saved: results.length - failed, failed };
    },
  },
  'cards group': {
    group: 'cards',
    usage: '<product_id> <card_id> [<card_id> …] [--batch <tag>] [--dry-run]',
    summary:
      'Several flavours under one receipt name: the cards it may be. The owner then picks per purchase, and until then the average counts.',
    notes: [
      'Save every card first, without --link. A group has at least 2 cards; more can be added later.',
      'It settles the product like a linked card: no further lookup, no photo request.',
      'Every card of the group counts against "links" of the day.',
      'The default batch is web-<today>, the one of the cards, so one undo takes both back.',
    ],
    options: { batch: text, 'dry-run': flag },
    positionals: [2, 21],
    run: ({ api, args: [productId, ...cardIds], options }) =>
      api.call('card_group', {
        product_id: productId,
        card_ids: cardIds,
        batch: options.batch ?? `web-${today()}`,
        ...(options['dry-run'] ? { dry_run: true } : {}),
      }),
  },
  'cards undo': {
    group: 'cards',
    usage: '<batch> [--confirm]',
    summary:
      'Remove the cards of one batch that nobody changed since, its groups and its links to other cards. Without --confirm: a preview.',
    notes: ['Only when the owner asks for it. Never part of the routine.'],
    options: { confirm: flag },
    positionals: [1, 1],
    run: ({ api, args, options }) =>
      api.call('cards_undo', { batch: args[0], confirm: options.confirm === true }),
  },

  'inbox list': {
    group: 'photos',
    usage: '[--limit 50]',
    summary: 'New label photos and scans from the owner.',
    options: { limit: text },
    run: ({ api, options }) => api.call('inbox', { limit: number(options, 'limit') }),
  },
  'inbox next': {
    group: 'photos',
    usage: '--out <dir> [--limit 10]',
    summary: 'Download new label photos in the order they were taken.',
    notes: ['Ordered by the time of the file (file_created_at), then by its name.'],
    options: { out: text, limit: text },
    required: ['out'],
    run: async (io) => {
      const { files } = await io.api.call('inbox', { limit: number(io.options, 'limit', 10) });
      return downloadAll(io, 'inbox_download', files, io.options.out);
    },
  },
  'inbox done': {
    group: 'photos',
    usage: '<file_id> [--card <card_id>] [--note "…"]',
    summary: 'The file was used.',
    options: { card: text, note: text },
    positionals: [1, 1],
    run: ({ api, args, options }) =>
      api.call('inbox_done', {
        file_id: args[0],
        status: 'processed',
        card_id: options.card,
        note: options.note,
      }),
  },
  'inbox ignore': {
    group: 'photos',
    usage: '<file_id> --note "…"',
    summary: 'The file shows no product, or nothing on it is readable.',
    options: { note: text },
    required: ['note'],
    positionals: [1, 1],
    run: ({ api, args, options }) =>
      api.call('inbox_done', { file_id: args[0], status: 'ignored', note: options.note }),
  },
  'cards photo': {
    group: 'photos',
    usage:
      '<card_id> --kind front|back|nutrition|ingredients|barcode|source_pdf|other (--inbox <file_id> | --file <path>) [--batch <tag>] [--note "…"]',
    summary: 'Attach an inbox file, or an own crop of one (4 MB), to a card.',
    notes: [
      'Only photos the owner took. Never a picture from a website.',
      'An inbox file may go to several cards. From the second card on it is copied, and the copy',
      'counts against photo_bytes of the day: attach a crop of the page (--file) if it is large.',
    ],
    options: { kind: text, inbox: text, file: text, batch: text, note: text },
    required: ['kind'],
    positionals: [1, 1],
    run: async ({ api, args, options }) => {
      if ((options.inbox == null) === (options.file == null)) {
        throw new CliError('usage', 'Give either --inbox <file_id> or --file <path>');
      }
      const photo = { inbox_file_id: options.inbox };
      if (options.file != null) {
        const bytes = await readFile(options.file).catch((error) => {
          throw new CliError('file', `Cannot read ${options.file}: ${error.code}`);
        });
        if (bytes.byteLength > MAX_PHOTO_BYTES) {
          throw new CliError('too_large', 'A photo may take 4 MB', 'Scale it to about 2000 px.');
        }
        photo.data = bytes.toString('base64');
      }
      return api.call('card_photo', {
        card_id: args[0],
        kind: options.kind,
        batch: options.batch ?? `label-${today()}`,
        note: options.note,
        ...photo,
      });
    },
  },
  'photos list': {
    group: 'photos',
    usage: '',
    summary: 'Products the owner is asked to photograph.',
    run: ({ api }) => api.call('photo_requests'),
  },
  'photos request': {
    group: 'photos',
    usage: '<requests.json> | <product_id> --reason "…" [--shots nutrition,ingredients,barcode]',
    summary: 'Ask for photos. The answer says per product whether it was accepted.',
    notes: [
      'The file is a list of {product_id, reason, shots}. Shots: front, back, nutrition, ingredients, barcode.',
      'At most 5 open requests per store; what the owner dismissed is not asked again.',
    ],
    options: { reason: text, shots: text },
    positionals: [1, 1],
    run: async (io) => {
      if (io.args[0].endsWith('.json')) {
        return io.api.call('photo_request', { items: await io.readJson(io.args[0]) });
      }
      return io.api.call('photo_request', {
        items: [
          {
            product_id: io.args[0],
            reason: await textOption(io, io.options, 'reason'),
            shots: list(io.options.shots),
          },
        ],
      });
    },
  },
  'photos resolve': {
    group: 'photos',
    usage: '<request_id> --status done|dismissed',
    summary: 'Close a request by hand. A saved and linked card closes it by itself.',
    options: { status: text },
    required: ['status'],
    positionals: [1, 1],
    run: ({ api, args, options }) =>
      api.call('photo_request_resolve', { request_id: args[0], status: options.status }),
  },

  notify: {
    group: 'household',
    usage:
      '--kind photo_request|attention|advice|info --title "…" --body "…" | --body-file <path> [--url /page] [--key <text>]',
    summary: 'A Telegram message to the household, in Ukrainian. The same --key is sent once.',
    notes: ['--url is a page of the app. Other links are refused, in the text too.'],
    options: {
      kind: text,
      title: text,
      body: text,
      'body-file': text,
      url: text,
      key: text,
    },
    required: ['kind', 'title'],
    run: async (io) =>
      io.api.call('notify', {
        kind: io.options.kind,
        title: io.options.title,
        body: await textOption(io, io.options, 'body'),
        url: io.options.url,
        dedupe_key: io.options.key,
      }),
  },
  shopping: {
    group: 'household',
    usage: '',
    summary: 'The shopping list with prices per store, store preferences and opening hours.',
    run: ({ api }) => api.call('shopping_list'),
  },
  advice: {
    group: 'household',
    usage: '--body "…" | --body-file <path> --until <ISO time> [--items <items.json>]',
    summary: 'Save shopping advice, shown in the app until the given time.',
    notes: [
      'The items file is a list of {"text": "…", "item_id": "…", "store": "…"}, shown under the text.',
      'item_id (from "ft shopping") and store are optional.',
    ],
    options: { body: text, 'body-file': text, until: text, items: text },
    required: ['until'],
    run: async (io) =>
      io.api.call('save_advice', {
        body: await textOption(io, io.options, 'body'),
        valid_until: io.options.until,
        ...(io.options.items ? { items: await io.readJson(io.options.items) } : {}),
      }),
  },
};
