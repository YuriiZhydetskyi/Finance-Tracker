import { base64ToBytes, sha256Hex } from '../_shared/encoding.ts';
import {
  packagedProductFromImport,
  makePackagedProductPhoto,
} from '../_shared/domain/factories.ts';
import {
  packagedProductPlausibility,
  validatePackagedProductImport,
} from '../_shared/domain/packaged-product-import.ts';
import { PACKAGED_PRODUCT_PHOTO_KINDS } from '../_shared/domain/nutrition.ts';
import {
  attributesFromJson,
  CARD_ATTRIBUTES_MAX,
  mergeAttributes,
} from '../_shared/domain/product-attributes.ts';
import { CARD_REVIEW_NOTES_MAX, mergeReviewNotes } from '../_shared/domain/review-notes.ts';
import {
  type PackagedProduct,
  type PackagedProductImport,
  PackagedProductImportSchema,
} from '../_shared/domain/schemas.ts';
import type { Op } from './handler.ts';
import {
  ApiError,
  type AgentContext,
  type Body,
  compact,
  integer,
  oneOf,
  optionalText,
  rows,
  rpc,
  text,
  textList,
} from './context.ts';
import { fileResponse, readStored } from './files.ts';

const BUCKET = 'packaging';
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const ID = { max: 64 };
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BATCH = {
  max: 60,
  pattern: /^[a-z0-9][a-z0-9._-]{2,59}$/,
  hint: 'A tag for everything saved in this run, for example web-2026-12-29.',
};
const LOOKUP_OUTCOMES = [
  'found',
  'not_found',
  'ambiguous',
  'blocked',
  'error',
  'not_needed',
] as const;

type StoredCard = Omit<PackagedProduct, 'raw_import_json'>;
type CardMatch = {
  card: StoredCard | null;
  possible: { card_id: string; name: string; barcode: string | null }[];
};
type SavedCard = {
  card_id: string | null;
  action: 'created' | 'completed' | 'linked' | 'unchanged';
  dry_run: boolean;
  filled: string[];
  linked: string[];
  already_linked: string[];
  link_conflicts: { product_id: string; card_id: string }[];
};
type InboxFile = {
  id: string;
  original_filename: string;
  mime_type: string;
  byte_size: number;
  content_sha256: string;
  storage_bucket: string;
  storage_path: string;
  status: string;
  packaged_product_id: string | null;
  created_at: string;
};

/** Fields a card keeps when it already has them; a different value is only reported. */
const COMPARED_FIELDS = [
  'name',
  'brand',
  'category',
  'package_size',
  'package_unit',
  'package_count',
  'nutrition_basis',
  'energy_kj',
  'energy_kcal',
  'fat_g',
  'saturated_fat_g',
  'carbohydrate_g',
  'sugars_g',
  'fibre_g',
  'protein_g',
  'salt_g',
  'nutri_score',
] as const;

export const cardOps: Record<string, Op> = {
  products: {
    async run(ctx, body) {
      type Row = Record<string, unknown> & { total_count: number | string };
      const found = await rpc<Row[] | null>(ctx, 'agent_products_without_card', {
        p_query: optionalText(body, 'query', { max: 200 }) ?? '',
        p_store: optionalText(body, 'store', { max: 120 }),
        p_receipt_id: optionalText(body, 'receipt_id', ID),
        p_since: optionalText(body, 'since', {
          max: 10,
          pattern: ISO_DATE,
          hint: 'since is a date: YYYY-MM-DD',
        }),
        p_todo: body.todo == null ? null : oneOf(body, 'todo', ['lookup', 'photo'] as const),
        p_limit: integer(body, 'limit', 30) || 30,
        p_offset: integer(body, 'offset', 0),
      });
      return {
        total: Number(found?.[0]?.total_count ?? 0),
        products: (found ?? []).map(({ total_count: _total, ...row }) => compact(row)),
      };
    },
  },

  lookups: {
    needsRun: true,
    async run(ctx, body) {
      const entries = body.entries;
      if (!Array.isArray(entries) || entries.length === 0 || entries.length > 100) {
        throw new ApiError(400, 'invalid', 'entries must be a list of 1 to 100 lookups');
      }
      const logged = await rpc<number>(ctx, 'log_product_lookups', {
        p_run_id: ctx.run_id,
        p_entries: entries.map((value) => lookupEntry(value as Body)),
      });
      return { logged, repeated: entries.length - logged };
    },
  },

  cards: {
    async run(ctx, body) {
      const barcode = optionalText(body, 'barcode', { max: 20 });
      const found = await rpc<Record<string, unknown>[] | null>(ctx, 'search_agent_cards', {
        p_query: optionalText(body, 'query', { max: 200 }) ?? '',
        p_barcode: barcode?.replace(/\D/g, '') ?? null,
        p_family_id: optionalText(body, 'product_family_id', { max: 80 }),
        p_batch: optionalText(body, 'batch', BATCH),
        p_limit: integer(body, 'limit', 20) || 20,
      });
      return { cards: (found ?? []).map(compact) };
    },
  },

  card: {
    async run(ctx, body) {
      const match = await matchCard(ctx, { card_id: text(body, 'card_id', ID) });
      if (!match.card) throw cardNotFound();
      return { card: compact(match.card) };
    },
  },

  card_save: {
    needsRun: (body) => body.dry_run !== true,
    run: saveCard,
  },

  card_group: {
    needsRun: (body) => body.dry_run !== true,
    async run(ctx, body) {
      return await rpc<object>(ctx, 'group_agent_cards', {
        p_product_id: text(body, 'product_id', ID),
        p_card_ids: textList(body, 'card_ids', 20),
        p_batch: text(body, 'batch', BATCH),
        p_dry_run: body.dry_run === true,
      });
    },
  },

  card_photo: {
    needsRun: true,
    run: addPhoto,
  },

  cards_undo: {
    needsRun: (body) => body.confirm === true,
    async run(ctx, body) {
      const confirmed = body.confirm === true;
      const { storage_paths: paths, ...result } = await rpc<
        Record<string, unknown> & { storage_paths: string[] }
      >(ctx, 'undo_agent_card_batch', {
        p_batch: text(body, 'batch', BATCH),
        p_dry_run: !confirmed,
      });
      if (confirmed && paths.length > 0) await removeObjects(ctx, paths);
      return {
        ...result,
        ...(confirmed ? {} : { next: 'Nothing was changed. Repeat with confirm: true to undo.' }),
      };
    },
  },

  inbox: {
    async run(ctx, body) {
      const files = await rows<InboxFile>(
        'packaging_inbox_files',
        ctx.deps.db
          .from('packaging_inbox_files')
          .select('id, original_filename, mime_type, byte_size, file_created_at, created_at')
          .eq('status', 'new')
          // The order they were taken in: neighbours usually show one product.
          .order('file_created_at', { nullsFirst: false })
          .order('original_filename')
          .order('id')
          .limit(Math.min(integer(body, 'limit', 50) || 50, 200)),
      );
      return { files: files.map(({ id, ...file }) => ({ file_id: id, ...file })) };
    },
  },

  inbox_download: {
    async run(ctx, body) {
      const file = await inboxFile(ctx, text(body, 'file_id', ID));
      const content = await readStored(ctx, file.storage_bucket, file.storage_path);
      return fileResponse(content, file.mime_type);
    },
  },

  inbox_done: {
    needsRun: true,
    async run(ctx, body) {
      const status = await rpc<string>(ctx, 'resolve_packaging_inbox_file', {
        p_file_id: text(body, 'file_id', ID),
        p_status: oneOf(body, 'status', ['processed', 'ignored'] as const),
        p_note: optionalText(body, 'note', { max: 500 }),
        p_card_id: optionalText(body, 'card_id', ID),
      });
      return { status };
    },
  },
};

async function saveCard(ctx: AgentContext, body: Body): Promise<object> {
  const source = oneOf(body, 'source', ['web', 'label'] as const);
  const batch = text(body, 'batch', BATCH);
  const links = textList(body, 'link_product_ids', 20);
  const dryRun = body.dry_run === true;

  const parsed = PackagedProductImportSchema.safeParse(body.card);
  if (!parsed.success) {
    throw invalidCard(
      parsed.error.issues.map((issue) => `${issue.path.join('.') || 'card'}: ${issue.message}`),
    );
  }
  const raw = parsed.data;
  const checked = await checkCard(ctx, raw);
  if (source === 'web' && !raw.product_url) {
    checked.errors.push(
      'product_url is required for a card from the web: the page it was read from',
    );
  }
  if (raw.product_url && !URL.canParse(raw.product_url)) {
    checked.errors.push('product_url is not a valid address');
  }
  if (checked.errors.length > 0) throw invalidCard(checked.errors, checked.warnings);

  const row = buildRow(raw, {
    // As parsed: a key the card does not have must not travel into the database.
    product: compact(raw),
    source: { kind: source, url: raw.product_url ?? null },
    batch,
  });
  const match = await matchCard(ctx, {
    card_id: optionalText(body, 'card_id', ID),
    barcode: row.barcode,
    name: row.name,
  });
  if (!match.card) {
    if (body.card_id != null) throw cardNotFound();
    if (match.possible.length > 0 && body.new_card !== true) {
      throw new ApiError(
        409,
        'possible_duplicate',
        'A card with this name exists, and only one of the two has a barcode',
        'Same product: send card_id to complete that card. Another product: make the names differ (size, flavour) or send new_card: true.',
        { possible: match.possible },
      );
    }
  } else {
    mergeLists(match.card, row);
  }

  const saved = await rpc<SavedCard>(ctx, 'save_agent_card', {
    p_card_id: match.card?.id ?? null,
    p_card: row,
    p_link_product_ids: links,
    p_source: source,
    p_batch: batch,
    p_run_id: ctx.run_id,
    p_dry_run: dryRun,
  });

  if (source === 'web' && !dryRun && saved.linked.length > 0) {
    await rpc(ctx, 'log_product_lookups', {
      p_run_id: ctx.run_id,
      p_entries: saved.linked.map((id) => ({
        product_id: id,
        source: hostOf(raw.product_url!),
        outcome: 'found',
        url: raw.product_url,
        card_id: saved.card_id,
      })),
    });
  }
  return {
    ...compact(saved),
    name: match.card?.name ?? row.name,
    ...(match.card ? { kept: differences(match.card, row) } : {}),
    ...(checked.warnings.length > 0 ? { warnings: checked.warnings } : {}),
  };
}

async function checkCard(
  ctx: AgentContext,
  raw: PackagedProductImport,
): Promise<{ errors: string[]; warnings: string[] }> {
  const { db } = ctx.deps;
  const [categories, families, variants] = await Promise.all([
    rows<{ name: string }>('categories', db.from('categories').select('name')),
    raw.product_family_id
      ? rows<{ id: string }>(
          'product_families',
          db.from('product_families').select('id').eq('id', raw.product_family_id),
        )
      : [],
    raw.product_variant_id
      ? rows<{ id: string; family_id: string }>(
          'product_variants',
          db.from('product_variants').select('id, family_id').eq('id', raw.product_variant_id),
        )
      : [],
  ]);
  // An existing card is not an error here: it is found by match_agent_card and completed.
  const catalogue = validatePackagedProductImport(raw, {
    categories: categories.map((row) => row.name),
    families,
    variants,
    existingByBarcode: new Map(),
    existingNamesWithoutBarcode: new Map(),
  });
  const plausibility = packagedProductPlausibility(raw);
  return {
    errors: [...catalogue.errors, ...plausibility.errors],
    // The stricter check reports a bad check digit or allergen as an error already.
    warnings: [...catalogue.warnings, ...plausibility.warnings].filter(
      (warning) => !/^(контрольна цифра|алергени поза списком)/.test(warning),
    ),
  };
}

function buildRow(raw: PackagedProductImport, rawJson: unknown): PackagedProduct {
  try {
    return packagedProductFromImport(raw, {
      import_source: 'edge-function',
      raw_import_json: rawJson,
    });
  } catch (error) {
    const issues = (error as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
    if (!issues) throw error;
    throw invalidCard(
      issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`),
    );
  }
}

/** The merge rules of the web import; the RPC then keeps every value already stored. */
function mergeLists(stored: StoredCard, row: PackagedProduct): void {
  row.attributes = mergeAttributes(attributesFromJson(stored.attributes), row.attributes);
  row.review_notes = mergeReviewNotes(stored.review_notes, row.review_notes);
  if (
    row.review_notes.length > CARD_REVIEW_NOTES_MAX ||
    Object.keys(row.attributes).length > CARD_ATTRIBUTES_MAX
  ) {
    throw new ApiError(
      409,
      'conflict',
      `The card would exceed ${String(CARD_REVIEW_NOTES_MAX)} review notes or ${String(CARD_ATTRIBUTES_MAX)} attributes`,
      'Send only what is new and important.',
    );
  }
}

function differences(stored: StoredCard, row: PackagedProduct) {
  return COMPARED_FIELDS.filter((field) => {
    const [before, offered] = [stored[field], row[field]];
    return before != null && offered != null && String(before) !== String(offered);
  }).map((field) => ({ field, on_card: stored[field], offered: row[field] }));
}

async function matchCard(
  ctx: AgentContext,
  by: { card_id?: string | null; barcode?: string | null; name?: string | null },
): Promise<CardMatch> {
  return await rpc<CardMatch>(ctx, 'match_agent_card', {
    p_card_id: by.card_id ?? null,
    p_barcode: by.barcode ?? null,
    p_name: by.name ?? null,
  });
}

async function addPhoto(ctx: AgentContext, body: Body): Promise<object> {
  const cardId = text(body, 'card_id', ID);
  const kind = oneOf(body, 'kind', PACKAGED_PRODUCT_PHOTO_KINDS);
  const batch = text(body, 'batch', BATCH);
  const note = optionalText(body, 'note', { max: 300 });
  const match = await matchCard(ctx, { card_id: cardId });
  if (!match.card) throw cardNotFound();

  const attach = (photo: {
    path: string;
    type: string;
    size: number;
    note: string | null;
    inbox_file_id?: string;
  }) =>
    rpc<object>(ctx, 'attach_agent_card_photo', {
      p_photo: makePackagedProductPhoto({
        packaged_product_id: cardId,
        storage_path: photo.path,
        kind,
        content_type: photo.type,
        byte_size: photo.size,
        note: photo.note,
      }),
      p_batch: batch,
      p_run_id: ctx.run_id,
      p_inbox_file_id: photo.inbox_file_id ?? null,
    });
  // Named by content, so a retry after a lost reply finds the first upload.
  const ownPath = (sha256: string, extension: string) =>
    `${ctx.owner_email}/${cardId}/agent-${sha256.slice(0, 40)}.${extension}`;

  const inboxId = optionalText(body, 'inbox_file_id', ID);
  if (inboxId) {
    const file = await inboxFile(ctx, inboxId);
    const photo = {
      type: file.mime_type,
      size: file.byte_size,
      note: note ?? file.original_filename,
      inbox_file_id: file.id,
    };
    const holder = await photoAt(ctx, file.storage_path);
    if (!holder || holder.packaged_product_id === cardId) {
      return attach({ ...photo, path: file.storage_path });
    }
    // One object belongs to one card, so a scan of several products is copied for the rest.
    const path = ownPath(
      file.content_sha256,
      file.storage_path.slice(file.storage_path.lastIndexOf('.') + 1),
    );
    return storeAndAttach(
      ctx,
      { path, size: file.byte_size },
      {
        store: async () => {
          const { error } = await ctx.deps.db.storage.from(BUCKET).copy(file.storage_path, path);
          // An earlier attempt may have copied it already: same content, same name.
          return error && !/exist/i.test(error.message) ? error : null;
        },
        attach: () => attach({ ...photo, path }),
      },
    );
  }

  const bytes = decodePhoto(body.data);
  const type = sniffType(bytes);
  const path = ownPath(await sha256Hex(bytes), type.extension);
  return storeAndAttach(
    ctx,
    { path, size: bytes.byteLength },
    {
      store: async () => {
        const { error } = await ctx.deps.db.storage
          .from(BUCKET)
          .upload(path, bytes, { contentType: type.mime, upsert: true });
        return error;
      },
      attach: () => attach({ path, type: type.mime, size: bytes.byteLength, note }),
    },
  );
}

/** Pays for an object of its own, stores it and gives it a photo row. */
async function storeAndAttach(
  ctx: AgentContext,
  object: { path: string; size: number },
  steps: { store: () => Promise<{ message: string } | null>; attach: () => Promise<object> },
): Promise<object> {
  const stored = await photoAt(ctx, object.path);
  if (stored) return { photo_id: stored.id, already: true };
  await rpc(ctx, 'reserve_agent_photo_upload', {
    p_storage_path: object.path,
    p_bytes: object.size,
  });
  // The object may exist in spite of an error, so the reservation stays; a retry of the
  // same photo uses it again.
  if (await steps.store()) throw new Error('Photo upload failed');
  try {
    return await steps.attach();
  } catch (failure) {
    // A definite refusal means no row points at the object. After any other error
    // the row may exist, and a photo must not lose its file.
    if (failure instanceof ApiError && (await removeObjects(ctx, [object.path]))) {
      await rpc(ctx, 'release_agent_photo_upload', { p_storage_path: object.path });
    }
    throw failure;
  }
}

async function photoAt(
  ctx: AgentContext,
  path: string,
): Promise<{ id: string; packaged_product_id: string } | undefined> {
  const found = await rows<{ id: string; packaged_product_id: string }>(
    'packaged_product_photos',
    ctx.deps.db
      .from('packaged_product_photos')
      .select('id, packaged_product_id')
      .eq('storage_path', path),
  );
  return found[0];
}

function decodePhoto(data: unknown): Uint8Array<ArrayBuffer> {
  if (typeof data !== 'string' || data === '') {
    throw new ApiError(400, 'invalid', 'Send either inbox_file_id or data (base64)');
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = base64ToBytes(data);
  } catch {
    throw new ApiError(400, 'invalid', 'data is not valid base64');
  }
  if (bytes.byteLength > MAX_PHOTO_BYTES) {
    throw new ApiError(413, 'too_large', 'A photo may take 4 MB', 'Scale it to about 2000 px.');
  }
  return bytes;
}

/** The type comes from the bytes: the bucket must not hold what only claims to be a photo. */
function sniffType(bytes: Uint8Array): { mime: string; extension: string } {
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  if (head.startsWith('\xFF\xD8\xFF')) return { mime: 'image/jpeg', extension: 'jpg' };
  if (head.startsWith('\x89PNG\r\n\x1A\n')) return { mime: 'image/png', extension: 'png' };
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) {
    return { mime: 'image/webp', extension: 'webp' };
  }
  if (head.startsWith('%PDF-')) return { mime: 'application/pdf', extension: 'pdf' };
  throw new ApiError(415, 'invalid', 'Only JPEG, PNG, WebP and PDF files can be attached');
}

async function removeObjects(ctx: AgentContext, paths: string[]): Promise<boolean> {
  const { error } = await ctx.deps.db.storage.from(BUCKET).remove(paths);
  if (error) ctx.deps.log.warn('orphaned agent photos', { count: paths.length });
  return !error;
}

async function inboxFile(ctx: AgentContext, id: string): Promise<InboxFile> {
  const found = await rows<InboxFile>(
    'packaging_inbox_files',
    ctx.deps.db
      .from('packaging_inbox_files')
      .select(
        'id, original_filename, mime_type, byte_size, content_sha256, storage_bucket, storage_path, status, packaged_product_id, created_at',
      )
      .eq('id', id),
  );
  if (!found[0]) throw new ApiError(404, 'not_found', `No inbox file ${id}`, 'List them: inbox.');
  return found[0];
}

function lookupEntry(entry: Body): Record<string, unknown> {
  if (!entry || typeof entry !== 'object') {
    throw new ApiError(400, 'invalid', 'Each lookup must be an object');
  }
  return {
    product_id: text(entry, 'product_id', ID),
    source: text(entry, 'source', {
      max: 80,
      pattern: /^[a-z0-9][a-z0-9.-]+$/,
      hint: 'The site searched, for example world.openfoodfacts.org, or none',
    }),
    outcome: oneOf(entry, 'outcome', LOOKUP_OUTCOMES),
    query: optionalText(entry, 'query', { max: 300 }),
    url: optionalText(entry, 'url', {
      max: 2000,
      pattern: /^https:\/\/\S+$/,
      hint: 'url must start with https://',
    }),
    note: optionalText(entry, 'note', { max: 500 }),
    card_id: optionalText(entry, 'card_id', ID),
  };
}

function hostOf(url: string): string {
  return new URL(url).hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .slice(0, 80);
}

function invalidCard(problems: string[], warnings: string[] = []): ApiError {
  return new ApiError(
    422,
    'invalid_card',
    'The card was not saved',
    'Correct the listed fields. What is not printed or not legible is null, never a guess.',
    { problems, ...(warnings.length > 0 ? { warnings } : {}) },
  );
}

function cardNotFound(): ApiError {
  return new ApiError(404, 'not_found', 'No such card', 'Search for it: cards.');
}
