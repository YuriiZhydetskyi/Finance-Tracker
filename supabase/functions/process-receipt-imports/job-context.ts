import { mergeKnownStores } from '../_shared/receipt-ai/known-stores.ts';
import { EMPTY_PRODUCT_TAXONOMY } from '../_shared/receipt-ai/taxonomy.ts';
import type { AiContext, ProductTaxonomyContext } from '../_shared/receipt-ai/types.ts';
import { BUCKET } from './constants.ts';
import { mailTextConfirmsOrder } from './domain.ts';
import { bytesToBase64 } from './encoding.ts';
import type { ParseRun } from './parsing.ts';
import type { AttemptHandle, ImportFile } from './types.ts';

/** Per-delivery mutable state that the failure path needs to finish journals correctly. */
export type JobRun = ParseRun & {
  workerAttempt: AttemptHandle | null;
  longReceiptMode: boolean;
  manualAttempt: AttemptHandle | null;
  manualAttemptFinished: boolean;
};

export type JobContext = {
  importFile: ImportFile;
  manualSubmission: boolean;
  /** Lifts the per-row evidence rule for an Amazon order; see allowsStructuredOrder. */
  structuredOrderAllowed: boolean;
  categories: string[];
  taxonomy: ProductTaxonomyContext;
  ctx: AiContext;
  base64: string;
};

export async function loadJobContext(run: JobRun): Promise<JobContext> {
  const { db } = run.deps;
  const { data: file, error: fileError } = await db
    .from('receipt_import_files')
    .select(
      'id, storage_path, mime_type, force_receipt, manual_json, parsed_json, agent_submitted_at',
    )
    .eq('id', run.job.import_file_id)
    .single();
  if (fileError || !file || (!file.storage_path && file.manual_json == null)) {
    throw new Error('Import file metadata unavailable');
  }
  const importFile = file as ImportFile;
  const manualSubmission = importFile.manual_json != null;
  const isEmailText = importFile.storage_path !== null && importFile.mime_type === 'text/plain';
  // Submitted JSON is not read against its scan or PDF, so those are not fetched.
  const needsDocument = !manualSubmission || isEmailText;

  const [
    documentResult,
    categoriesResult,
    productsResult,
    familiesResult,
    variantsResult,
    storeRegistryResult,
    storePatternsResult,
  ] = await Promise.all([
    needsDocument
      ? db.storage.from(BUCKET).download(importFile.storage_path!)
      : Promise.resolve({ data: null, error: null }),
    db.from('categories').select('name'),
    db.from('products').select('name').limit(50),
    db.from('product_families').select('id, name_uk, name_en, name_de').order('id'),
    db.from('product_variants').select('id, family_id, name_uk, name_en, name_de').order('id'),
    db.from('store_name_registry').select('canonical_name'),
    db.from('store_name_patterns').select('canonical_name'),
  ]);
  if (needsDocument && (documentResult.error || !documentResult.data)) {
    throw new Error('Stored document download failed');
  }
  if (categoriesResult.error) throw new Error('Category lookup failed');

  const categories = (categoriesResult.data ?? []).map((row) => row.name);
  const taxonomy: ProductTaxonomyContext =
    familiesResult.error || variantsResult.error
      ? EMPTY_PRODUCT_TAXONOMY
      : { families: familiesResult.data ?? [], variants: variantsResult.data ?? [] };
  const ctx: AiContext = {
    categories,
    products: productsResult.error ? [] : (productsResult.data ?? []),
    taxonomy,
    // A failed lookup only costs the spelling hint, never the import.
    known_stores: mergeKnownStores(
      storeRegistryResult.error ? null : storeRegistryResult.data,
      storePatternsResult.error ? null : storePatternsResult.data,
    ),
    mimeType: importFile.mime_type,
  };
  const stored = documentResult.data;
  const base64 =
    stored && !manualSubmission ? bytesToBase64(new Uint8Array(await stored.arrayBuffer())) : '';
  const emailText =
    stored && isEmailText ? new TextDecoder().decode(await stored.arrayBuffer()) : null;
  const structuredOrderAllowed = manualSubmission && allowsStructuredOrder(importFile, emailText);
  return {
    importFile,
    manualSubmission,
    structuredOrderAllowed,
    categories,
    taxonomy,
    ctx,
    base64,
  };
}

/**
 * An order email prints no receipt rows, so an Amazon order may be submitted
 * without per-row evidence in two cases only: pasted JSON, which has no document
 * at all, and an email whose stored text contains that very order number and
 * total. A scan or PDF stays evidence-audited, whoever submitted the JSON. API
 * output never gets here.
 */
function allowsStructuredOrder(importFile: ImportFile, emailText: string | null): boolean {
  if (!importFile.storage_path) return true;
  const { merchant_order_id: orderId, total_orig: total } = importFile.manual_json as {
    merchant_order_id?: unknown;
    total_orig?: unknown;
  };
  return emailText !== null && mailTextConfirmsOrder(emailText, orderId, total);
}
