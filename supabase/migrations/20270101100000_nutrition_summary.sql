-- What was bought, as nutrition (ADR-0042).
--
-- One call returns the totals of a period, the same figures by month and by
-- category, and what each card contributed. Sums go card by card over
-- v_item_card_shares, so a flavour average, package sizes and per-100 bases are
-- never mixed. What cannot be summed is reported by reason, never counted as zero.
--
-- The base of the figures is every purchased line of the food group plus any other
-- line whose card states nutrition. p_side narrows it to one person's part of
-- items.consumed_by; a shared line is split in half, a custom one by its numbers.

create function public.nutrition_summary(
  p_date_from date default null,
  p_date_to date default null,
  p_side text default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with
  -- A product once sold by weight is counted in kilograms from then on: exactly
  -- one kilogram prints as a whole quantity (the rule of the shopping list).
  weighed as (
    select distinct i.product_id
      from public.items i
     where i.total_orig > 0 and i.qty <> trunc(i.qty) and i.product_id is not null
  ),
  lines as (
    select i.id, i.product_id, i.qty, i.category, w.factor,
           i.total_eur * w.factor as eur,
           r.date as purchased_on, to_char(r.date, 'YYYY-MM') as month,
           coalesce(c.group_name = 'Продукти', false) as is_food
      from public.items i
      join public.receipts r on r.id = i.receipt_id
      left join public.categories c on c.name = i.category
     cross join lateral (
       select case i.consumed_by
                when 'his' then 1
                when 'hers' then 0
                when 'shared' then 0.5
                else coalesce(
                  split_part(substr(i.consumed_by, 8), '/', 1)::numeric
                    / nullif(
                        split_part(substr(i.consumed_by, 8), '/', 1)::numeric
                          + split_part(substr(i.consumed_by, 8), '/', 2)::numeric,
                        0),
                  0.5)
              end as his
     ) mark
     cross join lateral (
       select case
                when p_side is null then 1
                when p_side = 'his' then mark.his
                when p_side = 'hers' then 1 - mark.his
              end as factor
     ) w
     where i.total_orig > 0
       and (p_date_from is null or r.date >= p_date_from)
       and (p_date_to is null or r.date <= p_date_to)
       and w.factor > 0
  ),
  parts as (
    select l.id as item_id, l.category, l.month, l.purchased_on, l.is_food,
           k.id as card_id, k.name as card_name, k.brand, k.nutrition_basis,
           case when k.id is null then l.eur else l.eur * s.qty / nullif(l.qty, 0) end as eur,
           a.amount,
           num_nonnulls(
             k.energy_kj, k.energy_kcal, k.fat_g, k.saturated_fat_g, k.carbohydrate_g,
             k.sugars_g, k.fibre_g, k.protein_g, k.salt_g) > 0 as has_nutrition,
           coalesce(k.energy_kcal, k.energy_kj / 4.184) as energy_kcal,
           k.fat_g, k.saturated_fat_g, k.carbohydrate_g, k.sugars_g, k.fibre_g,
           k.protein_g, k.salt_g
      from lines l
      left join public.v_item_card_shares s on s.item_id = l.id
      left join public.packaged_products k on k.id = s.packaged_product_id
     -- Grams or millilitres bought, in the unit of the card's per-100 column. A
     -- unit that does not match that column stays unknown: no density is assumed.
     cross join lateral (
       select s.qty * l.factor * case
                -- A fractional quantity on a receipt is a weight in kilograms.
                when l.qty <> trunc(l.qty) then
                  case when k.nutrition_basis = 'per_100_g' then 1000 end
                when k.nutrition_basis = 'per_100_g' and k.package_unit = 'g' then k.package_size
                when k.nutrition_basis = 'per_100_g' and k.package_unit = 'kg'
                  then k.package_size * 1000
                when k.nutrition_basis = 'per_100_ml' and k.package_unit = 'ml' then k.package_size
                when k.nutrition_basis = 'per_100_ml' and k.package_unit = 'l'
                  then k.package_size * 1000
                when k.nutrition_basis = 'per_100_g' and k.package_size is null
                     and l.product_id in (select product_id from weighed) then 1000
              end as amount
     ) a
  ),
  base as (
    select p.*,
           case
             when p.card_id is null then 'no_card'
             when not p.has_nutrition then 'no_nutrition'
             when p.amount is null then 'no_amount'
             else 'counted'
           end as status
      from (
        select parts.*, bool_or(has_nutrition) over (partition by item_id) as line_has_nutrition
          from parts
      ) p
     where p.is_food or p.line_has_nutrition
  ),
  -- scope is 'total', 'month', 'category' or 'card'; key names the group inside it.
  spending as (
    select case
             when grouping(month) = 0 then 'month'
             when grouping(category) = 0 then 'category'
             else 'total'
           end as scope,
           coalesce(month, category, '') as key,
           jsonb_build_object(
             'eur', round(coalesce(sum(eur), 0), 2),
             'counted_eur', round(coalesce(sum(eur) filter (where status = 'counted'), 0), 2),
             'no_card_eur', round(coalesce(sum(eur) filter (where status = 'no_card'), 0), 2),
             'no_nutrition_eur',
               round(coalesce(sum(eur) filter (where status = 'no_nutrition'), 0), 2),
             'no_amount_eur', round(coalesce(sum(eur) filter (where status = 'no_amount'), 0), 2)
           ) as data,
           min(purchased_on) as first_date,
           max(purchased_on) as last_date
      from base
     group by grouping sets ((), (month), (category))
  ),
  nutrient_sums as (
    select case
             when grouping(b.month) = 0 then 'month'
             when grouping(b.category) = 0 then 'category'
             when grouping(b.card_id) = 0 then 'card'
             else 'total'
           end as scope,
           coalesce(b.month, b.category, b.card_id, '') as key,
           n.nutrient,
           sum(b.amount * n.per_100 / 100) as total,
           sum(b.eur) filter (where n.per_100 is not null) as known_eur
      from base b
     cross join lateral (values
       ('energy_kcal', b.energy_kcal), ('fat_g', b.fat_g),
       ('saturated_fat_g', b.saturated_fat_g), ('carbohydrate_g', b.carbohydrate_g),
       ('sugars_g', b.sugars_g), ('fibre_g', b.fibre_g),
       ('protein_g', b.protein_g), ('salt_g', b.salt_g)
     ) as n(nutrient, per_100)
     where b.status = 'counted'
     group by grouping sets
       ((n.nutrient), (b.month, n.nutrient), (b.category, n.nutrient), (b.card_id, n.nutrient))
  ),
  nutrients as (
    select scope, key,
           jsonb_object_agg(nutrient, jsonb_build_object(
             'total', round(total, 2),
             'known_eur', round(coalesce(known_eur, 0), 2))) as data
      from nutrient_sums
     group by scope, key
  ),
  buckets as (
    select s.scope, s.key, s.first_date, s.last_date,
           s.data || jsonb_build_object('nutrients', coalesce(n.data, '{}'::jsonb)) as data
      from spending s
      left join nutrients n on n.scope = s.scope and n.key = s.key
  ),
  cards as (
    select card_id, card_name, brand, nutrition_basis,
           sum(eur) as eur, sum(amount) as amount
      from base
     where status = 'counted'
     group by card_id, card_name, brand, nutrition_basis
  )
  select jsonb_build_object(
    'totals', (
      select b.data || jsonb_build_object('first_date', b.first_date, 'last_date', b.last_date)
        from buckets b where b.scope = 'total'),
    'months', coalesce((
      select jsonb_agg(b.data || jsonb_build_object('month', b.key) order by b.key)
        from buckets b where b.scope = 'month'), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(b.data || jsonb_build_object('category', b.key)
                       order by (b.data ->> 'eur')::numeric desc, b.key)
        from buckets b where b.scope = 'category'), '[]'::jsonb),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'card_id', c.card_id,
               'name', c.card_name,
               'brand', c.brand,
               'basis', c.nutrition_basis,
               'amount', round(c.amount, 1),
               'eur', round(c.eur, 2),
               'nutrients', coalesce(n.data, '{}'::jsonb))
             order by c.eur desc, c.card_id)
        from cards c
        left join nutrients n on n.scope = 'card' and n.key = c.card_id), '[]'::jsonb)
  );
$$;

revoke execute on function public.nutrition_summary(date, date, text) from public, anon;
grant execute on function public.nutrition_summary(date, date, text) to authenticated;

comment on function public.nutrition_summary(date, date, text) is
  'Nutrition of what was bought (ADR-0042): {totals, months, categories, cards}. Spending is split into counted_eur, no_card_eur, no_nutrition_eur and no_amount_eur; a nutrient total is null when nothing states it, and known_eur says how much of the spending it covers. p_side: his, hers or null for everything. Subject to caller RLS.';
