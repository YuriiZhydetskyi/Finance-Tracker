import { describe, expect, it } from 'vitest';
import { checkReceipt } from './receipt-check.ts';
import { orderReceipt, receipt } from './testing.ts';

type Row = Record<string, unknown>;
const rows = (value: Record<string, unknown>) => value.items as Row[];

describe('checkReceipt', () => {
  it('accepts a receipt that adds up', () => {
    expect(checkReceipt(receipt())).toEqual({
      ok: true,
      problems: [],
      warnings: [],
      rows_total: 6.23,
      printed_total: 6.23,
    });
  });

  it('says how much is missing', () => {
    const value = receipt();
    value.items = rows(value).filter((_row, index) => index !== 1);
    rows(value).forEach((row, index) => (row.source_ordinal = index + 1));
    const { ok, problems } = checkReceipt(value);
    expect(ok).toBe(false);
    expect(problems[0]).toBe(
      'The rows add up to 3.73, the receipt prints 6.23: 2.50 is missing from the rows.',
    );
    expect(problems.join(' ')).toContain('Never add a balancing row');
  });

  it('points at a row listed twice and at a row with the wrong sign', () => {
    const twice = receipt();
    rows(twice).push({ ...rows(twice)[1], source_ordinal: 5 });
    expect(checkReceipt(twice).problems.join('\n')).toMatch(/Row 2 «Limonade» is worth exactly/);

    const sign = receipt({ total_orig: 5.73, total_raw_text: 'SUMME 5,73' });
    expect(checkReceipt(sign).problems.join('\n')).toMatch(/Row 3 «Pfand» is worth half of that/);
  });

  it('names the row whose own line does not multiply out', () => {
    const value = receipt();
    rows(value)[3]!.unit_price_orig = 1.5;
    expect(checkReceipt(value).problems.join('\n')).toMatch(
      /Row 4 «Bananen»: quantity x price gives 1\.12, the line prints 1\.49/,
    );
  });

  it('lists every row with missing evidence at once', () => {
    const value = receipt();
    delete rows(value)[0]!.raw_text;
    delete rows(value)[2]!.printed_line_total_orig;
    expect(checkReceipt(value).problems).toEqual([
      'Row 1 «Butterkeks»: missing or wrong raw_text.',
      'Row 3 «Pfand»: missing or wrong printed_line_total_orig.',
    ]);
  });

  it('refuses what the import worker refuses, in its words', () => {
    expect(checkReceipt(receipt({ date: '2026-02-30' })).problems).toEqual([
      'Не вдалося надійно прочитати дату.',
    ]);
    expect(checkReceipt(receipt({ total_raw_text: 'SUMME 9,99' })).problems).toEqual([
      expect.stringContaining('підсумок не знайдено'),
    ]);
    expect(checkReceipt({ items: [] }).problems).toEqual([
      expect.stringContaining('article_count'),
    ]);
    expect(checkReceipt(null).ok).toBe(false);
  });

  it('explains a register that counts deposit lines as articles', () => {
    const value = receipt({
      store: 'ALDI SÜD',
      article_count: 4,
      article_count_raw_text: '4 Artikel',
    });
    expect(checkReceipt(value).problems.join('\n')).toMatch(/row_kind "item"/);
    rows(value)[2]!.row_kind = 'item';
    expect(checkReceipt(value).ok).toBe(true);
  });

  it('warns when the time would be dropped', () => {
    const { ok, warnings } = checkReceipt(
      receipt({ fiscal_time: '18:05', fiscal_time_raw_text: null }),
    );
    expect(ok).toBe(true);
    expect(warnings).toEqual([expect.stringContaining('The time is ignored')]);
  });

  it('checks categories and families once the vocabulary is known', () => {
    const value = receipt();
    rows(value)[0]!.category_suggestion = 'Sweets';
    rows(value)[1]!.product_family_id = 'lemonade';
    const check = checkReceipt(value, {
      vocabulary: { categories: ['Солодке', 'Pfand'], families: ['milk'], variants: [] },
    });
    expect(check.problems).toEqual([expect.stringContaining('"Sweets"')]);
    expect(check.warnings).toEqual([expect.stringContaining('"lemonade"')]);
  });

  it('refuses a JSON that contradicts an earlier reading', () => {
    expect(checkReceipt(receipt(), { reference: { total_orig: 7.23 } }).problems).toEqual([
      expect.stringContaining('7.23'),
    ]);
  });

  it('treats an order mail by the rule of the worker', () => {
    const order = orderReceipt();
    const mail = 'Bestellnummer 123-1234567-1234567, Gesamtsumme 1.234,56 EUR';
    expect(checkReceipt(order, { mailText: mail })).toMatchObject({ ok: true, warnings: [] });
    expect(checkReceipt(order, { mailText: null }).problems).toEqual([
      expect.stringContaining('raw_text'),
    ]);
    expect(checkReceipt(order, { mailText: mail.replace('1.234,56', '1,00') }).ok).toBe(false);
    // Document unknown: allowed for now, with a warning about what it rests on.
    expect(checkReceipt(order)).toMatchObject({
      ok: true,
      warnings: [expect.stringContaining('order mail')],
    });
    // The rule is about Amazon only.
    expect(checkReceipt({ ...order, store: 'Shop A' }, { mailText: mail }).ok).toBe(false);
  });
});
