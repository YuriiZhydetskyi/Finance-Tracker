---
name: product-cards-labels
description: How to turn the owner's label photos and scans from the inbox into packaged-product cards. Covers grouping pages by product, reading barcodes with a decoder, completing an existing web card, attaching the photos and linking the store product. Use for files from "ft inbox next".
---

# Product cards from label photos

`ft` = `node tools/agent/ft.mjs`. Card format: [card-format.md](../product-cards-web/card-format.md).

```bash
ft inbox next --out /tmp/ft/inbox
pip install -q zxing-cpp pymupdf pillow
python3 tools/agent/read-barcodes.py /tmp/ft/inbox/*
```

1. **Look at all files before writing anything.** They come in the order they were taken
   (`file_created_at`, then the file name). Photos taken one after another usually show one product
   from several sides, so an unlabelled side belongs to its neighbour. Different flavours or sizes are different products. The same product again in a later
   file is still one card.
2. **Barcode**: only a number the decoder printed. Digits read by eye are not a barcode, and neither is
   a number the decoder did not confirm. ALDI prints the same number after `AS:`; it counts when the
   decoder read it too. `AN:` and `AM:` are internal codes. If the decoder finds nothing, crop and
   enlarge the bars once, then leave `barcode: null` with a review note.
3. **Transcribe from the photo only.** Not from memory, not from the web. A value that is cut off,
   blurred or covered is `null`. If a whole side is missing, one review note says which.
4. **Find the existing card**: `ft cards search --barcode <digits>`, then `ft cards search <words>`. A card
   filled from the web is often there already. Complete it (`--card <card_id>`), do not make a
   second one. If the label contradicts it (`kept` in the answer), the label is right: the card keeps
   its value, so add a review note such as «На етикетці 439 ккал, на картці 450: перевір».
5. **Find the bought product**: `ft products --query <words>`, also `--store`. Link it (`--link`) only when
   the receipt name, the shop and the date make it certain. Two candidates: do not link, and name
   both in a review note. If the product has a group (`one_of_group` in `ft cards search`) or the
   receipt name covers several flavours, add the card with `ft cards group` instead of `--link`: see
   "Several fit: a group" in [product-cards-web](../product-cards-web/SKILL.md).
6. **Save, attach, finish the file**:

   ```bash
   ft cards save /tmp/ft/card.json --source label --link <product_id>
   ft cards photo <card_id> --inbox <file_id> --kind nutrition
   ft inbox done <file_id> --card <card_id>
   ```

   `--kind`: `front`, `back`, `nutrition`, `ingredients`, `barcode`, `other`; a multi-page PDF is
   `source_pdf`. Of two photos of the same side attach the clearer one, and close the other with
   `ft inbox done` too. A PDF with several products is attached to each of their cards; `ft inbox done`
   comes after the last one. From the second card on the file is copied and counts against the
   `photo_bytes` of the day. For a PDF of more than 4 MB attach only the page of the product
   instead: cut it out and use `ft cards photo <card_id> --file <path> --kind other`.

Special cases:

- **Weighed meat, fish, cheese**: the code starts with 2 and holds the price. No barcode, no package
  size. Everything else on the label is welcome.
- **Shelf tags of loose produce**: a card with the full name, variety, class and origin, without
  nutrition. Never ask for such photos.
- **A receipt in the inbox** is not a label: `ft inbox ignore <file_id> --note "Це чек"`, and tell the owner
  in the summary to put it into the folder for receipts.
- **Nothing readable, or no product**: `ft inbox ignore` with the reason in Ukrainian.
