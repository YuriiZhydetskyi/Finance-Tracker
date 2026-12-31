---
name: photo-requests
description: How to ask the owner to photograph product labels that could not be found on the web. Covers which products are worth a photo, how many per shop, which shots, and the single Telegram message. Use after the web lookup of new receipts.
---

# Photo requests

`ft` = `node tools/agent/ft.mjs`. A request costs a person time, so ask little and ask well.

**Candidates**: `ft products --todo photo --since <30 days ago>`, whoever saved the receipt. These are
products without a card whose search failed and that nobody was asked about. Shops that already
have five open requests are left out and come back when a place is free.

**Not worth a photo**: loose produce, bakery and counter goods, weighed meat, fish and cheese, bags,
clothes, household goods without a list of contents, one-off purchases that will not come back.
Settle them, otherwise every run offers them again:
`ft lookup <product_id> --source none --outcome not_needed`.

**Several flavours under one name** need no photo when each has a page: make a group instead, see
[product-cards-web](../product-cards-web/SKILL.md). Ask only when the flavours cannot be found.

**How many**: at most five open requests per shop, those bought most often (`purchases_count`) first.
The app refuses more, and never asks again for what the owner dismissed.

```bash
ft photos request /tmp/ft/requests.json
```

```json
[
  {
    "product_id": "<product_id>",
    "reason": "На сайті магазину немає складу",
    "shots": ["nutrition", "ingredients", "barcode"]
  }
]
```

- `reason`: one short Ukrainian sentence for a person holding the package. Not «ambiguous», but «Є кілька
  смаків, і сторінок у них немає».
- `shots`: only what is missing. Usually `nutrition`, `ingredients` and `barcode`; `front` when the name
  or flavour is unclear; `back` when everything is on one side.

The answer has a `status` per product. `dismissed_before` is final. `store_limit_reached` means not
now: a later run gets the product again.

**Then one message for all new requests of the run**, only if at least one has the status `requested`:

```bash
ft notify --kind photo_request --title "Сфотографуй етикетки: 3" \
  --body-file /tmp/ft/photos.txt --url /packaged-products --key photos-<request_id>
```

`<request_id>` is the first new one of the answer, so that every group of new requests is announced
exactly once. The body lists shop and products, one per line, with the shots in plain words («таблиця
поживності, склад, штрихкод»). Leave out prices, ids and explanations about lookups.

A request closes by itself when the product gets a card or a group. Close one that became pointless in another
way with `ft photos resolve <request_id> --status dismissed`: it is never asked again.
`--status done` means photographed; without a card the product may be asked for again.
