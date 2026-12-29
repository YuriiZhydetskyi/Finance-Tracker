import { mergeKnownStores } from '../_shared/receipt-ai/known-stores.ts';
import type { Op } from './handler.ts';
import {
  ApiError,
  type AgentContext,
  type Body,
  compact,
  integer,
  oneOf,
  rows,
  rpc,
  stableJson,
  text,
  textList,
} from './context.ts';
import { fileResponse, readStored } from './files.ts';
import { checkReceipt } from './receipt-check.ts';

const BUCKET = 'receipts';
const ID = { max: 64 };
type ImportFile = {
  file_id: string;
  status: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string | null;
  document_kind: string | null;
  exception_kind: string | null;
  error_message: string | null;
  receipt_id: string | null;
  duplicate_receipt_id: string | null;
  agent_submitted_at: string | null;
  created_at: string;
  /** May be opened and answered: the SQL rule agent_import_file_open(). */
  open_to_agent: boolean;
  manual_json: unknown;
  reference: unknown;
};

type WaitingFile = Record<string, unknown> & { storage_path?: string };

export const receiptOps: Record<string, Op> = {
  receipts: {
    async run(ctx, body) {
      const waiting = await rpc<WaitingFile[] | null>(ctx, 'list_agent_receipt_files', {
        p_limit: Math.min(integer(body, 'limit', 50) || 50, 200),
      });
      return {
        files: (waiting ?? []).map(({ storage_path: _path, ...file }) => compact(file)),
      };
    },
  },

  receipt_file: {
    async run(ctx, body) {
      const file = await agentFile(ctx, body);
      return {
        ...publicFile(file),
        ...(body.with_json === true && file.manual_json
          ? { submitted_json: file.manual_json }
          : {}),
      };
    },
  },

  receipt_download: {
    async run(ctx, body) {
      const file = await agentFile(ctx, body);
      if (!file.storage_path) throw new ApiError(404, 'not_found', 'The file has no document');
      return fileResponse(await readStored(ctx, BUCKET, file.storage_path), file.mime_type);
    },
  },

  receipt_submit: {
    needsRun: true,
    async run(ctx, body) {
      const file = await importFile(ctx, text(body, 'file_id', ID));
      const receipt = body.receipt;
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
        throw new ApiError(400, 'invalid', 'receipt must be one JSON object');
      }
      const same = file.manual_json != null && stableJson(file.manual_json) === stableJson(receipt);
      if (!file.open_to_agent) {
        if (same) return { ...publicFile(file), already_submitted: true };
        throw notForAgent(file);
      }
      if (same && file.status === 'needs_review') {
        throw new ApiError(
          409,
          'already_refused',
          `This exact JSON was refused before: ${file.error_message ?? 'no reason recorded'}`,
          'Correct it, or leave the file to the owner.',
        );
      }

      const check = checkReceipt(receipt, {
        reference: file.reference,
        vocabulary: await vocabulary(ctx),
        mailText: await orderMailText(ctx, file, receipt),
      });
      if (!check.ok && body.for_review !== true) {
        throw new ApiError(
          422,
          'receipt_does_not_add_up',
          'The receipt would be refused by the import',
          'Read the document again and correct the rows. If it is the document that does not add up, send the same JSON with for_review: true, and the owner will look at it.',
          { problems: check.problems, warnings: check.warnings },
        );
      }
      await rpc(ctx, 'agent_submit_receipt', { p_file_id: file.file_id, p_manual_json: receipt });
      return {
        file_id: file.file_id,
        status: 'queued',
        ...(check.ok ? {} : { for_review: true, problems: check.problems }),
        ...(check.warnings.length > 0 ? { warnings: check.warnings } : {}),
        next: 'The import runs every 30 seconds. Ask receipt_status later.',
      };
    },
  },

  receipt_reject: {
    needsRun: true,
    async run(ctx, body) {
      const file = await importFile(ctx, text(body, 'file_id', ID));
      const kind = oneOf(body, 'kind', ['not_receipt', 'uncertain'] as const);
      const message = text(body, 'message', {
        max: 1000,
        hint: 'Say in Ukrainian what the document is, or what cannot be read.',
      });
      if (file.status === 'needs_review' && file.exception_kind === kind) {
        return { ...publicFile(file), already_rejected: true };
      }
      if (file.status !== 'awaiting_agent') {
        throw new ApiError(
          409,
          'conflict',
          `The file is ${file.status} and is not waiting for a decision`,
          'Leave it: the owner sees it in the app.',
        );
      }
      await rpc(ctx, 'agent_reject_receipt', {
        p_file_id: file.file_id,
        p_document_kind: kind,
        p_message: message,
      });
      return { file_id: file.file_id, status: 'needs_review', exception_kind: kind };
    },
  },

  receipt_status: {
    async run(ctx, body) {
      const ids = textList(body, 'file_ids', 100);
      if (ids.length === 0) throw new ApiError(400, 'invalid', 'file_ids is required');
      const files = await rpc<ImportFile[] | null>(ctx, 'agent_import_files', {
        p_file_ids: ids,
        p_limit: ids.length,
      });
      return { files: (files ?? []).map(publicFile) };
    },
  },

  attention: {
    async run(ctx, body) {
      const [files, owner] = await Promise.all([
        rpc<ImportFile[] | null>(ctx, 'agent_import_files', {
          p_limit: integer(body, 'limit', 50) || 50,
        }),
        rpc<Record<string, number>>(ctx, 'agent_imports_for_owner'),
      ]);
      return { files: (files ?? []).map(publicFile), for_owner: owner };
    },
  },

  reference: {
    async run(ctx) {
      const { db } = ctx.deps;
      type Named = { id: string; name_de: string | null; name_uk: string | null };
      const [categories, families, variants, registry, patterns] = await Promise.all([
        rows<{ name: string }>('categories', db.from('categories').select('name').order('name')),
        rows<Named>(
          'product_families',
          db.from('product_families').select('id, name_de, name_uk').order('id'),
        ),
        rows<Named & { family_id: string }>(
          'product_variants',
          db.from('product_variants').select('id, family_id, name_de, name_uk').order('id'),
        ),
        rows<{ canonical_name: string }>(
          'store_name_registry',
          db.from('store_name_registry').select('canonical_name'),
        ),
        rows<{ canonical_name: string }>(
          'store_name_patterns',
          db.from('store_name_patterns').select('canonical_name'),
        ),
      ]);
      const label = (row: Named) => [row.name_de, row.name_uk].filter(Boolean).join(' / ');
      const byFamily: Record<string, Record<string, string>> = {};
      for (const variant of variants) {
        (byFamily[variant.family_id] ??= {})[variant.id] = label(variant);
      }
      return {
        categories: categories.map((row) => row.name),
        stores: mergeKnownStores(registry, patterns),
        families: Object.fromEntries(families.map((row) => [row.id, label(row)])),
        variants_by_family: byFamily,
      };
    },
  },
};

async function importFile(ctx: AgentContext, id: string): Promise<ImportFile> {
  const found = await rpc<ImportFile[] | null>(ctx, 'agent_import_files', { p_file_ids: [id] });
  const file = found?.[0];
  if (!file) {
    throw new ApiError(
      404,
      'not_found',
      `No import file ${id}`,
      'List the waiting ones: receipts.',
    );
  }
  return file;
}

/** Only documents meant for the agent: not every receipt of the household. */
async function agentFile(ctx: AgentContext, body: Body): Promise<ImportFile> {
  const file = await importFile(ctx, text(body, 'file_id', ID));
  if (!file.open_to_agent) throw notForAgent(file);
  return file;
}

function notForAgent(file: ImportFile): ApiError {
  const state = [file.status, file.exception_kind].filter(Boolean).join(', ');
  return new ApiError(
    409,
    'conflict',
    `The file is not open to you (${state})`,
    'Leave it: the owner sees it in the app.',
  );
}

/** The stored mail an order JSON is compared with, or null for a scan, a photo or a PDF. */
async function orderMailText(
  ctx: AgentContext,
  file: ImportFile,
  receipt: object,
): Promise<string | null> {
  if (file.mime_type !== 'text/plain' || !file.storage_path) return null;
  if (!(receipt as Body).merchant_order_id) return null;
  return (await readStored(ctx, BUCKET, file.storage_path)).text();
}

function publicFile(file: ImportFile): Record<string, unknown> {
  const {
    storage_path: _path,
    manual_json: _json,
    reference: _reference,
    open_to_agent: _open,
    ...rest
  } = file;
  return compact(rest);
}

async function vocabulary(ctx: AgentContext) {
  const { db } = ctx.deps;
  const [categories, families, variants] = await Promise.all([
    rows<{ name: string }>('categories', db.from('categories').select('name')),
    rows<{ id: string }>('product_families', db.from('product_families').select('id')),
    rows<{ id: string }>('product_variants', db.from('product_variants').select('id')),
  ]);
  return {
    categories: categories.map((row) => row.name),
    families: families.map((row) => row.id),
    variants: variants.map((row) => row.id),
  };
}
