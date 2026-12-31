---
name: product-cards-web
description: How to fill packaged-product cards (nutrition, ingredients, allergens, product link) from shop pages and Open Food Facts for products bought but still without a card. Covers which source fits which shop, what counts as the same product, what may be stored and how to log lookups. Use after new receipts and for the backlog of products without a card.
---

# Product cards from the web

`ft` = `node tools/agent/ft.mjs`. The card format is in
[card-format.md](card-format.md): read it before the first card.

For every product from `ft products …`:

1. **Look at what is known.** `lookups` lists earlier searches. Do not repeat a source that said
   `not_found` or `undone`, or one that was `blocked` in the last 30 days. A product with
   an open `photo_request` can still get a web card. The `note` of an `ambiguous` one lists the
   candidates: make a group of them (below) instead of searching again. `--todo lookup` leaves those
   products out; `ft products --query <words>` shows them.
2. **Skip what needs no card**: loose produce, bakery and counter goods, weighed meat and cheese,
   deposits, bags, flowers, gift cards. Settle it once with
   `ft lookup <product_id> --source none --outcome not_needed`, and no run offers it again.
3. **Search the app first**: `ft cards search <words>`, also with other words and `--family <id>`. The
   same product from another shop has the same card: link it with
   `ft cards save card.json --source web --card <card_id> --link <product_id>`.
4. **Search the web** in the order below, decide by the matching rule, save or log.

## Sources

| Bought at                 | First                                                                                                                                                                                                      | Then            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| ALDI SÜD                  | the product page: `https://www.aldi-sued.de/produkt/` + 12 zeros + the six-digit article number of the receipt (`store_product_code`). With flavours: 9 zeros + number + `001`, `002`, … and several pages | Open Food Facts |
| any other shop            | the shop's own product page, if a search finds it                                                                                                                                                          | Open Food Facts |
| a brand product, any shop | the maker's product page                                                                                                                                                                                   | Open Food Facts |

**Open Food Facts**, at most one request every seven seconds:

```bash
UA="household-card-agent/1.0"
F="code,product_name,product_name_de,brands,quantity,ingredients_text_de,allergens_tags,traces_tags,nutriments,url"
curl -s -A "$UA" "https://search.openfoodfacts.org/search?q=leibniz+butterkeks&langs=de&page_size=10&fields=code,product_name,brands,quantity"
curl -s -A "$UA" "https://world.openfoodfacts.org/api/v2/product/<barcode>.json?fields=$F"
```

The search pages of the website itself (`/cgi/search.pl`) are closed to automated clients: do not use
them. `product_url` is `https://world.openfoodfacts.org/product/<barcode>`. Volunteers type the data
in, so compare it with common sense: an entry without a quantity, or whose numbers do not fit
together, is not a source.

**Refused access.** A 403, a captcha, a "are you human" page or a login wall means the site does not
want automated visitors: `ft lookup <product_id> --source www.aldi-sued.de --outcome blocked`, once,
then leave that site alone for the rest of the run. No other headers, no browser, no copy from a
cache or a translation service. If only the content is missing because the page builds itself with
JavaScript, you may open it once in the preinstalled Chrome with its ordinary settings
(`google-chrome --headless --dump-dom <url>`). If that is refused too, it is `blocked`.

`CONNECT tunnel failed, response 403` is not the site: the cloud environment does not allow the host.
Log nothing, use another source and name the host in the run summary.

## What counts as the same product

Receipt names are short and cut off. Brand, kind, **flavour or variety**, and **size** must all agree,
as far as the receipt shows them, and nothing may contradict.

- One candidate fits and no other one could: match.
- The receipt shows no flavour or size and there are several: a group (next section). Do not take the
  most popular one.
- An own-brand product (Milsani, GUT&GÜNSTIG, ja!) matches only an entry of that own brand.
- The price can support a match, it can never make one.
- The ALDI page of the printed article number is the product itself. If its name does not fit the
  receipt, the number was reused: `not_found`.
- A match with a small doubt: save it and put the doubt into `review_notes`. A real doubt: no card.

## Several fit: a group

One receipt name often covers a whole line of flavours, and the household buys different ones. Then the
product gets a card for each of them, and the owner picks in the app which one a purchase was. Until
then the app shows the average.

1. Collect every flavour that fits the receipt name, the shop and what the receipt says about the size.
   Each one must be a real product with its own page. No page, no card: never derive a flavour from
   its neighbour.
2. Save one card per flavour, **without `--link`**. Search the app first: a card can be in several
   groups.
3. Group them, under the batch of the cards:

   ```bash
   ft cards group <product_id> <card_id> <card_id> <card_id> --dry-run
   ft cards group <product_id> <card_id> <card_id> <card_id>
   ```

- Different sizes of the same line may stand in one group, if the receipt does not tell them apart.
- A group is for candidates that fit equally. If the receipt decides for one, link that one.
- Every flavour is a card and a link of the day. Finish one product before the next; when the day's
  number runs out, group what is saved (at least two) and add the rest another day with the same
  command.
- Only one of several has a page: no card. Log `ambiguous` with the candidates in `--note`.

## What may be stored

Facts: name, size, nutrition per 100 g or ml, ingredients, allergens, barcode, origin, and the link to
the page. **No pictures, no descriptions, no advertising text, no reviews.** `product_url` is
required and must be the page the values were read from.

- `barcode` only if the page prints it. The article number of a shop is not a barcode.
- `nutri_score` only from the label or the shop's page. The grade in Open Food Facts is calculated:
  leave it `null`.
- Allergens of Open Food Facts carry a prefix: `en:milk` is `milk`. Check that the key exists in the
  card format.

## Save and log

```bash
ft cards save /tmp/ft/card.json --source web --link <product_id> --dry-run
ft cards save /tmp/ft/card.json --source web --link <product_id>
ft lookup <product_id> --source world.openfoodfacts.org --outcome not_found --query "butterkeks 200g"
```

Several cards at once: a JSON list of `{"card": {…}, "link": ["<product_id>"]}` in one file. A saved
web card logs `found` itself. Every search that ended without a card must be logged, otherwise the
next run searches again: `ft lookups <file>` takes a list. A failed search leads to a photo request.

- `invalid_card`: correct the fields it lists; what you cannot confirm becomes `null`.
- `possible_duplicate`: open the listed card (`ft cards get`). Usually it is the same product: add
  `--card <card_id>`.
- `kept` in the answer: the card already had another value, and it stays. If yours is clearly right,
  save again with a `review_notes` entry that says so.
- `link_conflicts`: the product already belongs to another card. Leave it.
