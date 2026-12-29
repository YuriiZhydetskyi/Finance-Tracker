// The receipt gate of the import worker, run before a submission instead of after.
//
// The rules are the worker's own functions, imported and not copied, so a receipt
// that passes here is not refused there. This file only adds readable detail about
// what does not add up. tools/agent runs the same file locally (Node strips the types).

import type { BulkParsedDocument, ParsedItem } from '../_shared/receipt-ai/types.ts';
import {
  auditReceiptEvidence,
  checkReceiptArithmetic,
  mailTextConfirmsOrder,
  prepareReceipt,
  reassociateMisattachedMultiplier,
  validateManualReceiptSubmission,
} from '../process-receipt-imports/domain.ts';

export type ReceiptCheck = {
  ok: boolean;
  problems: string[];
  warnings: string[];
  rows_total: number | null;
  printed_total: number | null;
};

export type ReceiptVocabulary = {
  categories: readonly string[];
  families?: readonly string[];
  variants?: readonly string[];
};

type RowField = [field: string, isPresent: (value: unknown) => boolean];

const VALUE_FIELDS: RowField[] = [
  ['product_name', isText],
  ['qty', isNumber],
  ['unit_price_orig', isNumber],
  ['printed_line_total_orig', isNumber],
];
const EVIDENCE_FIELDS: RowField[] = [
  ['source_ordinal', isNumber],
  ['raw_text', isText],
  ['row_kind', isText],
  ['qty_evidence', isText],
];

export function checkReceipt(
  value: unknown,
  options: {
    reference?: unknown;
    vocabulary?: ReceiptVocabulary;
    /** Text of the order mail; null when the document is no mail; left out when unknown. */
    mailText?: string | null;
  } = {},
): ReceiptCheck {
  const orderMail = orderMailMatch(value, options.mailText);
  const result: ReceiptCheck = {
    ok: false,
    problems: missingRowFields(
      value,
      orderMail === 'no' ? [...VALUE_FIELDS, ...EVIDENCE_FIELDS] : VALUE_FIELDS,
    ),
    warnings: [],
    rows_total: null,
    printed_total: null,
  };

  let parsed: BulkParsedDocument;
  try {
    parsed = validateManualReceiptSubmission(value, options.reference ?? null);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unreadable receipt JSON';
    if (result.problems.length === 0) result.problems.push(message);
    return result;
  }
  if (result.problems.length > 0) return result;
  parsed = reassociateMisattachedMultiplier(parsed).parsed;

  const arithmetic = checkReceiptArithmetic(parsed);
  if (arithmetic) {
    result.rows_total = arithmetic.computedTotal;
    result.printed_total = arithmetic.printedTotal;
    if (!arithmetic.matches) {
      result.problems.push(
        ...explainDifference(parsed.items, arithmetic.computedTotal, arithmetic.printedTotal),
      );
    }
  }
  const evidence = auditReceiptEvidence(parsed, {
    allowStructuredAmazonOrder: orderMail !== 'no',
  });
  for (const issue of evidence.issues) {
    const name = issue.itemIndex == null ? null : parsed.items[issue.itemIndex]?.product_name;
    result.problems.push(name ? `${issue.message} («${name}»)` : issue.message);
    if (issue.code === 'article_count_item_mismatch') {
      const deposits = parsed.items.filter((item) => item.row_kind === 'deposit').length;
      if (deposits > 0) {
        result.problems.push(
          'If this register counts the deposit lines as articles, give those rows row_kind "item".',
        );
      }
    }
  }
  if (!arithmetic || arithmetic.matches) {
    const prepared = prepareReceipt(
      parsed,
      1,
      new Set(options.vocabulary?.categories ?? []),
      () => 'check',
      null,
    );
    if (!prepared.ok) result.problems.push(prepared.reason);
  }

  const raw = value as Record<string, unknown>;
  if (orderMail === 'unknown' && missingRowFields(value, EVIDENCE_FIELDS).length > 0) {
    result.warnings.push(
      'Taken as an order mail without printed rows. That holds only for a plain-text Amazon mail whose text contains this merchant_order_id and total_orig; every scan, photo and PDF needs raw_text and the other evidence in each row.',
    );
  }
  if (parsed.time == null) {
    result.warnings.push(
      raw.time || raw.fiscal_time || raw.payment_time
        ? 'The time is ignored: give fiscal_time or payment_time as HH:MM together with its *_raw_text, the printed line that shows it.'
        : 'No time. Give fiscal_time (or payment_time) and its *_raw_text when the receipt prints one: it tells two receipts of one day apart.',
    );
  }
  if (options.vocabulary) checkVocabulary(parsed.items, options.vocabulary, result);
  result.ok = result.problems.length === 0;
  return result;
}

/**
 * An order mail prints no receipt rows. The worker accepts it without per-row evidence
 * when the stored text holds the order number and the total; this asks
 * the same question before submission.
 */
function orderMailMatch(value: unknown, mailText?: string | null): 'yes' | 'no' | 'unknown' {
  const { merchant_order_id: orderId, total_orig: total } = (value ?? {}) as Record<
    string,
    unknown
  >;
  if (mailText === null || !isText(orderId) || !isNumber(total)) return 'no';
  if (mailText === undefined) return 'unknown';
  return mailTextConfirmsOrder(mailText, orderId, total) ? 'yes' : 'no';
}

function missingRowFields(value: unknown, fields: RowField[]): string[] {
  const items = (value as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  const problems: string[] = [];
  items.forEach((item, index) => {
    const row = (item ?? {}) as Record<string, unknown>;
    const missing = fields
      .filter(([field, isPresent]) => !isPresent(row[field]))
      .map(([field]) => field);
    if (missing.length > 0) {
      problems.push(`Row ${rowLabel(row, index)}: missing or wrong ${missing.join(', ')}.`);
    }
  });
  return problems;
}

/** Names the row that most likely explains the gap: a repeat, a wrong sign, a wrong line. */
function explainDifference(items: ParsedItem[], computed: number, printed: number): string[] {
  const difference = cents(printed) - cents(computed);
  const amount = money(Math.abs(difference));
  const problems = [
    `The rows add up to ${money(cents(computed))}, the receipt prints ${money(cents(printed))}: ` +
      (difference > 0
        ? `${amount} is missing from the rows.`
        : `the rows hold ${amount} too much.`),
  ];
  const lineCents = (item: ParsedItem) =>
    cents(item.qty * (item.unit_price_orig - (item.discount_orig ?? 0)));
  items.forEach((item, index) => {
    const total = lineCents(item);
    const label = rowLabel(item, index);
    if (total !== 0 && total === -difference) {
      problems.push(`Row ${label} is worth exactly that: is it printed once but listed twice?`);
    } else if (total !== 0 && 2 * total === -difference) {
      problems.push(
        `Row ${label} is worth half of that: check its sign (Leergut, Rabatt and Storno are negative).`,
      );
    }
    const printedLine = item.printed_line_total_orig;
    if (printedLine != null && Math.abs(total - cents(printedLine)) > 2) {
      problems.push(
        `Row ${label}: quantity x price gives ${money(total)}, the line prints ${money(cents(printedLine))}.`,
      );
    }
  });
  if (problems.length === 1) {
    problems.push(
      'Read the document again from top to bottom and compare every line. Never add a balancing row.',
    );
  }
  return problems;
}

function checkVocabulary(
  items: ParsedItem[],
  vocabulary: ReceiptVocabulary,
  result: ReceiptCheck,
): void {
  const categories = new Set(vocabulary.categories);
  const families = new Set(vocabulary.families ?? []);
  const variants = new Set(vocabulary.variants ?? []);
  items.forEach((item, index) => {
    const label = rowLabel(item, index);
    if (!item.category_suggestion || !categories.has(item.category_suggestion)) {
      result.problems.push(
        `Row ${label}: category_suggestion "${item.category_suggestion ?? ''}" is not one of the app's categories (op reference).`,
      );
    }
    if (item.product_family_id && !families.has(item.product_family_id)) {
      result.warnings.push(
        `Row ${label}: family "${item.product_family_id}" does not exist and is dropped.`,
      );
    }
    if (item.product_variant_id && !variants.has(item.product_variant_id)) {
      result.warnings.push(
        `Row ${label}: variant "${item.product_variant_id}" does not exist and is dropped.`,
      );
    }
  });
}

function rowLabel(row: { product_name?: unknown }, index: number): string {
  return `${String(index + 1)} «${typeof row.product_name === 'string' ? row.product_name : '?'}»`;
}

function cents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100);
}

function money(value: number): string {
  return (value / 100).toFixed(2);
}

function isText(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

function isNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}
