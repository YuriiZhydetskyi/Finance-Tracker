---
name: recognise-receipts
description: How to turn a scanned receipt, a PDF invoice or an order mail into the exact JSON the import of this app accepts, with German receipt specifics (Pfand, Leergut, Rabatt, Storno, weighed goods, article counts) and Amazon order mails. Use for every document from "ft receipts next" and when correcting a receipt that did not add up.
---

# Recognising receipts

`ft` = `node tools/agent/ft.mjs`.

```bash
ft reference --out /tmp/ft/reference.json   # once per run: categories, stores, families
ft receipts next --out /tmp/ft/receipts     # downloads the oldest documents, prints their paths
ft receipts check /tmp/ft/f1.json --reference /tmp/ft/reference.json
ft receipts submit <file_id> /tmp/ft/f1.json
```

Open each file yourself with the Read tool and transcribe what you see. A PDF of more than ten
pages needs the `pages` argument. If small print is unclear, render that part larger and look again.
Write the JSON to a file, check it, correct it, submit it. One file = one receipt.

First decide what the document is:

- **receipt**: a till receipt, or an invoice or order that is already paid.
- `ft receipts reject <file_id> --kind not_receipt --message "…"`: anything else, such as an unpaid
  offer, a shipping or advertising mail, or a page of product labels.
- `--kind uncertain`: probably a receipt, but the shop, the date, the total or some rows cannot be
  read, or the file holds several receipts. The message (Ukrainian) says what exactly is unreadable.

## The JSON

```json
{
  "document_kind": "receipt",
  "store": "Beispielmarkt",
  "store_address": "Musterstraße 1, 12345 Musterstadt",
  "date": "2026-12-28",
  "fiscal_time": "18:05",
  "fiscal_time_raw_text": "28.12.2026 18:05 Bon 1234",
  "payment_time": null,
  "payment_time_raw_text": null,
  "currency": "EUR",
  "total_orig": 7.5,
  "total_raw_text": "SUMME EUR 7,50",
  "article_count": null,
  "article_count_raw_text": null,
  "merchant_order_id": null,
  "items": [
    {
      "source_ordinal": 1,
      "raw_text": "297855 Butterkeks 1,49 B",
      "row_kind": "item",
      "product_name": "Butterkeks",
      "product_code": "297855",
      "qty": 1,
      "qty_evidence": "implicit_one",
      "unit_price_orig": 1.49,
      "discount_orig": 0,
      "printed_line_total_orig": 1.49,
      "category_suggestion": "Солодке",
      "product_family_id": null,
      "product_variant_id": null,
      "brand": null,
      "is_organic": false,
      "tax_class": null
    },
    {
      "source_ordinal": 2,
      "raw_text": "2 x 1,79 Vollmilch 3,58 B",
      "row_kind": "item",
      "product_name": "Vollmilch",
      "product_code": null,
      "qty": 2,
      "qty_evidence": "explicit_multiplier",
      "unit_price_orig": 1.79,
      "discount_orig": 0,
      "printed_line_total_orig": 3.58,
      "category_suggestion": "Молочка",
      "product_family_id": "milk",
      "product_variant_id": "whole_milk",
      "brand": null,
      "is_organic": false,
      "tax_class": null
    },
    {
      "source_ordinal": 3,
      "raw_text": "Bananen 0,956 kg x 1,29 EUR/kg 1,23",
      "row_kind": "item",
      "product_name": "Bananen",
      "product_code": null,
      "qty": 0.956,
      "qty_evidence": "weight_or_volume",
      "unit_price_orig": 1.29,
      "discount_orig": 0,
      "printed_line_total_orig": 1.23,
      "category_suggestion": "Овочі/фрукти",
      "product_family_id": null,
      "product_variant_id": null,
      "brand": null,
      "is_organic": false,
      "tax_class": null
    },
    {
      "source_ordinal": 4,
      "raw_text": "Mineralwasser 0,99",
      "row_kind": "item",
      "product_name": "Mineralwasser",
      "product_code": null,
      "qty": 1,
      "qty_evidence": "implicit_one",
      "unit_price_orig": 0.99,
      "discount_orig": 0,
      "printed_line_total_orig": 0.99,
      "category_suggestion": "Напої",
      "product_family_id": null,
      "product_variant_id": null,
      "brand": null,
      "is_organic": false,
      "tax_class": null
    },
    {
      "source_ordinal": 5,
      "raw_text": "Rabatt -0,29",
      "row_kind": "discount",
      "product_name": "Mineralwasser",
      "product_code": null,
      "qty": 1,
      "qty_evidence": "implicit_one",
      "unit_price_orig": -0.29,
      "discount_orig": 0,
      "printed_line_total_orig": -0.29,
      "category_suggestion": "Напої",
      "product_family_id": null,
      "product_variant_id": null,
      "brand": null,
      "is_organic": false,
      "tax_class": null
    },
    {
      "source_ordinal": 6,
      "raw_text": "Pfand 0,25 EUR 0,75",
      "row_kind": "deposit",
      "product_name": "Pfand",
      "product_code": null,
      "qty": 1,
      "qty_evidence": "implicit_one",
      "unit_price_orig": 0.75,
      "discount_orig": 0,
      "printed_line_total_orig": 0.75,
      "category_suggestion": "Pfand",
      "product_family_id": null,
      "product_variant_id": null,
      "brand": null,
      "is_organic": null,
      "tax_class": null
    },
    {
      "source_ordinal": 7,
      "raw_text": "Leergut -0,25",
      "row_kind": "refund",
      "product_name": "Leergut",
      "product_code": null,
      "qty": 1,
      "qty_evidence": "implicit_one",
      "unit_price_orig": -0.25,
      "discount_orig": 0,
      "printed_line_total_orig": -0.25,
      "category_suggestion": "Pfand",
      "product_family_id": null,
      "product_variant_id": null,
      "brand": null,
      "is_organic": null,
      "tax_class": null
    }
  ]
}
```

### Head

- `store`: the name in the header without legal form and operator (GmbH, OHG, e.K., Inh.). If the
  shop is in `stores` of the reference, copy that spelling exactly.
- `date`: the purchase date, `YYYY-MM-DD`. Never the scan date or a date from the file name.
- `fiscal_time` is the till's time, `payment_time` the card terminal's, both `HH:MM`, each together
  with the printed text that shows it (`*_raw_text`). A time without its text is ignored. The time
  tells two receipts of one day apart, so look for it.
- `total_orig`: the amount to pay ("SUMME", "Zu zahlen", "Gesamtbetrag"). Not "Gegeben", "Rückgeld",
  a subtotal or the net sum. `total_raw_text` is that line as printed, with the amount in it.
- `article_count`: only when the receipt prints a count ("22 Artikel"), with the text in
  `article_count_raw_text`. Otherwise `null`. Never count yourself: this number checks your work.
- `currency`: `EUR`, `UAH`, `PLN` or `USD`.

### Rows

- One entry per printed money line, top to bottom, `source_ordinal` 1, 2, 3 without gaps. Two equal
  lines are two purchases: keep both. For a product that repeats, count its lines once downwards and
  once upwards.
- `raw_text`: the shortest printed text that proves name, quantity and price, copied character by
  character. Include the line below or above when the multiplier or weight stands there.
- `product_name`: as printed, not translated and not completed. `product_code`: the article number
  printed before the name (ALDI prints six digits), otherwise `null`.
- `printed_line_total_orig`: the amount at the end of the line. Required for every row.
- `qty` is always positive:
  - nothing printed: `1`, `implicit_one`. A lone `1`, `2`, `A` or `B` at the right edge is the tax
    class, not a quantity.
  - `2 x 1,79`, `2 Stk`: the count, `explicit_multiplier`, and the price of **one** piece.
  - `0,956 kg x 1,29 EUR/kg`: the weight with its decimals, `weight_or_volume`, and the price **per
    kg or litre**.
- A line like `2 x 1,79` between two products belongs to the one whose line total is 3,58. Test
  both neighbours.
- `discount_orig` stays `0`: a printed discount is a row of its own.

### Negative lines

The price is negative, never the quantity. Never leave such a line out or net it with another.

| Printed                                                                                 | row_kind       | product_name                                    |
| --------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------- |
| Rabatt, Aktion, Preisänderung, Nachlass, Coupon with a minus                            | `discount`     | the product of the row above, with its category |
| the same product again with a minus (Storno)                                            | `cancellation` | the same name; the positive row stays too       |
| Leergut, Pfandrückgabe                                                                  | `refund`       | as printed, category `Pfand`                    |
| Pfand with a positive amount                                                            | `deposit`      | as printed, category `Pfand`                    |
| "neuer Preis", "Sie zahlen", "Zwischensumme", "Sie sparen", the tax table, bonus points | leave out      | information only, not money of this receipt     |

If an amount discount is on the whole receipt, it is one `discount` row named as printed.

### Classification

- `category_suggestion`: exactly one of `categories` in the reference. Required for every row.
- `product_family_id`, `product_variant_id`: ids from the reference, the variant inside its family.
  Search the file for the German word. If the printed name does not make the product certain, both
  are `null`.
- `brand`: only if printed in the line. `is_organic`: `true` only if the line says Bio; `false` for a
  clearly named food without it; otherwise `null`.

## When it does not add up

`ft receipts check` names the difference and the rows that could explain it. In this order:

1. Compare every row with the image again. Usual causes: a repeated line missed, two neighbouring
   prices swapped (the total can still match), a missed Rabatt or Leergut, a line total taken for a
   unit price, a tax class taken for a quantity.
2. Printed article count one or more too high: some tills count deposit lines. Then, and only if the
   number of `deposit` rows explains the difference exactly, give those rows `row_kind: "item"`.
3. Still different, although every printed line is in the JSON: the document itself does not add up or
   is damaged. Submit with `--for-review`: the owner sees everything you read.

**Never add a balancing row, change a price or drop a row to make the sum fit.** A receipt that waits
for the owner is a good result. A wrong receipt that adds up is the worst one.

## Order mails

A mail arrives as a `.txt` file (or as its PDF attachment). The first lines (From, Date, Subject)
were added by the importer.

- Only paid orders and invoices. Shipping, delivery and review mails are `not_receipt`. A refund mail
  is `uncertain`.
- `store` is the shop, for example `Amazon`, not the mail service. If the body prints no time, use the
  Date line as `payment_time` and copy it to `payment_time_raw_text`.
- `merchant_order_id`: **always fill it when an order number is printed**, exactly as printed (Amazon:
  `123-1234567-1234567`). Two mails about one order then become one receipt: the second one ends as
  `duplicate`, which is fine.
- Shipping and service fees that are part of the paid total are rows. A coupon or Spar-Abo discount
  is a `discount` row.
- Several orders in one mail: all their rows with the printed overall total. No overall total printed:
  reject as `uncertain`.
- A plain-text Amazon mail prints no till rows. There, and only there, `source_ordinal`, `raw_text`,
  `row_kind` and `qty_evidence` may be left out, provided `merchant_order_id` and `total_orig` both
  stand in the mail exactly. `printed_line_total_orig` and `total_raw_text` stay required. Check with
  `ft receipts check order.json --mail /tmp/ft/receipts/<file_id>.txt`. For a scan, a photo or a PDF of
  an Amazon invoice every row needs its evidence like any other receipt.
- Amazon rows may carry `product_url` (amazon.de) and `product_image_url` (m.media-amazon.com) when
  the mail contains them.
