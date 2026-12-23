-- The product's page at a retailer, maker or product database, so a card can
-- point at its source.
-- https only: the value is rendered as a link.
--
-- Cards filled from a web page before this column existed keep the address in
-- raw_import_json; the backfill copies it over.

alter table public.packaged_products
  add column product_url text
    constraint packaged_products_product_url_https
      check (product_url is null or product_url ~ '^https://[^[:space:]]+$');

comment on column public.packaged_products.product_url is
  'Web page of this product at a retailer, maker or product database (https). NULL when unknown.';

update public.packaged_products
   set product_url = raw_import_json ->> 'product_url'
 where raw_import_json ->> 'product_url' ~ '^https://[^[:space:]]+$';
