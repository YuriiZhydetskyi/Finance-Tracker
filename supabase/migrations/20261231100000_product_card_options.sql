-- One receipt name, several concrete products (ADR-0041).
--
-- A shop article can cover a whole line: one code for ten flavours of a chocolate
-- bar. products.packaged_product_id holds one card, so such a product had none.
--
--   product_card_options  the cards a store product may stand for;
--   item_card_choices     which of them a purchase was, per unit: 2 of A, 1 of B;
--   v_item_card_shares    the one place that says what a purchased line consists of.
--
-- products.packaged_product_id keeps its meaning and becomes the default of a group:
-- "usually this one". It applies to the units nobody chose; without it they are
-- spread evenly over the group, which is what makes any sum over the view an average.
--
-- "Option", not "variant": product_variants is the taxonomy.

-- ── Tables ──────────────────────────────────────────────────────────────────
-- A key of its own, not (product_id, packaged_product_id): PostgREST reads a table
-- whose primary key consists of two foreign keys as a many-to-many link, and then
-- refuses every existing packaged_products -> products embed as ambiguous.
create table public.product_card_options (
  id                   bigint generated always as identity primary key,
  product_id           text not null references public.products(id) on delete cascade,
  packaged_product_id  text not null references public.packaged_products(id) on delete cascade,
  -- Set when the agent added the row: how undo_agent_card_batch finds it.
  agent_batch          text,
  created_at           timestamptz not null default now(),
  unique (product_id, packaged_product_id)
);

create index idx_product_card_options_card on public.product_card_options (packaged_product_id);
create index idx_product_card_options_batch
  on public.product_card_options (agent_batch) where agent_batch is not null;

comment on table public.product_card_options is
  'The cards one store product may stand for (flavours sold under one article). A product with rows here needs no card of its own. See ADR-0041.';

create table public.item_card_choices (
  item_id              text not null references public.items(id) on delete cascade,
  packaged_product_id  text not null references public.packaged_products(id) on delete cascade,
  qty                  numeric(10, 3) not null check (qty > 0),
  created_at           timestamptz not null default now(),
  primary key (item_id, packaged_product_id)
);

create index idx_item_card_choices_card on public.item_card_choices (packaged_product_id);

comment on table public.item_card_choices is
  'Which options a purchase was and how many units of each. Units not listed are unknown. A choice that is no longer an option of the product is kept but ignored by v_item_card_shares. Written by set_item_card_choices().';

alter table public.product_card_options enable row level security;
alter table public.item_card_choices    enable row level security;

revoke all on public.product_card_options, public.item_card_choices
  from public, anon, authenticated;
grant select, insert, delete on public.product_card_options, public.item_card_choices to authenticated;
grant all on public.product_card_options, public.item_card_choices to service_role;

create policy allowlist_all_product_card_options on public.product_card_options
  for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));
create policy allowlist_all_item_card_choices on public.item_card_choices
  for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

-- Like close_photo_request_on_product_change: a group answers an open request, and
-- closing it must never fail the write that fired the trigger.
create function public.close_photo_request_on_card_option()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    update public.photo_requests
       set status = 'done', resolved_at = now()
     where product_id = new.product_id and status = 'open';
  exception when others then
    raise warning 'photo request of product % was not closed: %', new.product_id, sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.close_photo_request_on_card_option() from public, anon, authenticated;

create trigger trg_product_card_options_close_photo_request
  after insert on public.product_card_options
  for each row execute function public.close_photo_request_on_card_option();

-- ── What a purchased line consists of ───────────────────────────────────────
create view public.v_item_card_shares
with (security_invoker = on) as
select i.id as item_id, i.receipt_id, i.product_id, s.packaged_product_id, s.qty, s.source
  from public.items i
  join public.products p on p.id = i.product_id
 cross join lateral (
   with chosen as (
     select c.packaged_product_id, c.qty
       from public.item_card_choices c
      where c.item_id = i.id
        and (c.packaged_product_id = p.packaged_product_id or exists (
              select 1 from public.product_card_options o
               where o.product_id = p.id and o.packaged_product_id = c.packaged_product_id))
   ),
   rest as (
     select i.qty - coalesce(sum(c.qty), 0) as qty from chosen c
   )
   select c.packaged_product_id, c.qty::numeric as qty, 'chosen'::text as source from chosen c
   union all
   select p.packaged_product_id, r.qty, 'linked'
     from rest r where r.qty > 0 and p.packaged_product_id is not null
   union all
   select o.packaged_product_id, r.qty / count(*) over (), 'average'
     from rest r
     join public.product_card_options o on o.product_id = p.id
    where r.qty > 0 and p.packaged_product_id is null
 ) s
 where i.total_orig > 0;

revoke all on public.v_item_card_shares from public, anon, authenticated;
grant select on public.v_item_card_shares to authenticated, service_role;

comment on view public.v_item_card_shares is
  'The cards behind each purchased line and the units that fall to each; the units of a line add up to items.qty. source: chosen (item_card_choices), linked (the product''s own card), average (an equal part of every option). Any nutrition total is a sum over these rows, card by card, so sizes and per-100 bases are never mixed. A NULL nutrient is unknown, not zero. Subject to caller RLS.';

create function public.set_item_card_choices(p_item_id text, p_choices jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_product_id text;
  v_qty        numeric;
begin
  if jsonb_typeof(p_choices) is distinct from 'array' then
    raise exception 'p_choices must be a JSON array' using errcode = '22023';
  end if;
  select i.product_id, i.qty into v_product_id, v_qty
    from public.items i where i.id = p_item_id for update;
  if not found then
    raise exception 'Purchase not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_choices) as c(card_id text, qty numeric)
     where not exists (
       select 1 from public.product_card_options o
        where o.product_id = v_product_id and o.packaged_product_id = c.card_id)
  ) then
    raise exception 'The card is not one of the options of this product' using errcode = '22023';
  end if;
  if (select sum(c.qty) from jsonb_to_recordset(p_choices) as c(card_id text, qty numeric)) > v_qty then
    raise exception 'More units chosen than bought' using errcode = '22023';
  end if;

  delete from public.item_card_choices where item_id = p_item_id;
  insert into public.item_card_choices (item_id, packaged_product_id, qty)
  select p_item_id, c.card_id, c.qty
    from jsonb_to_recordset(p_choices) as c(card_id text, qty numeric);
end;
$$;

revoke all on function public.set_item_card_choices(text, jsonb) from public, anon, authenticated;
grant execute on function public.set_item_card_choices(text, jsonb) to authenticated, service_role;

comment on function public.set_item_card_choices(text, jsonb) is
  'Replaces what a purchase was: [{card_id, qty}], options of its product, together at most items.qty. An empty array makes it unknown again.';

-- ── A product with a group is done ──────────────────────────────────────────
-- Everything that lists or counts products without a card reads this view.
create or replace view public.v_packaging_link_targets
with (security_invoker = on) as
select p.id, p.name, p.store, p.store_product_code, p.category, p.brand,
       p.is_organic, p.product_family_id, p.product_variant_id,
       p.packaging_not_applicable
  from public.products p
 where p.packaged_product_id is null
   and not exists (select 1 from public.product_card_options o where o.product_id = p.id)
   and not public.is_deposit_product(p.category, p.name)
   -- A row seen only as a negative line (refund, coupon, Rabatt) was never a
   -- purchase of a physical product. A row with no items at all stays: it has
   -- simply not been bought yet.
   and not (
     exists (select 1 from public.items i where i.product_id = p.id and i.total_orig < 0)
     and not exists (select 1 from public.items i where i.product_id = p.id and i.total_orig > 0)
   );

comment on view public.v_packaging_link_targets is
  'Store rows a packaging card can still be linked to: not linked, no group of options, not a bottle deposit and not a refund-only line, flagged «Без упаковки» or not. Subject to caller RLS.';

-- ── The agent records a group ───────────────────────────────────────────────
create function public.group_agent_cards(
  p_product_id text,
  p_card_ids   text[],
  p_batch      text,
  p_dry_run    boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_product  public.products;
  v_ids      text[] := array(select distinct unnest(p_card_ids) order by 1);
  v_existing text[];
  v_added    text[];
  v_unknown  text;
begin
  if p_batch is null or p_batch !~ '^[a-z0-9][a-z0-9._-]{2,59}$' then
    raise exception 'batch must be 3..60 characters of a-z, 0-9, dot, dash or underscore'
      using errcode = 'PT400';
  end if;
  if cardinality(v_ids) not between 1 and 20 then
    raise exception 'Between 1 and 20 cards are required' using errcode = 'PT400';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('agent_cards', 0));
  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product % not found', p_product_id using errcode = 'PT404';
  end if;
  select c.id into v_unknown from unnest(v_ids) as c(id)
   where not exists (select 1 from public.packaged_products k where k.id = c.id) limit 1;
  if v_unknown is not null then
    raise exception 'Card % not found', v_unknown using errcode = 'PT404';
  end if;

  v_existing := array(select o.packaged_product_id from public.product_card_options o
                       where o.product_id = p_product_id);
  if cardinality(v_existing) = 0 then
    if v_product.packaged_product_id is not null then
      raise exception 'Product % already belongs to card %', p_product_id, v_product.packaged_product_id
        using errcode = 'PT409';
    end if;
    -- «Без упаковки», a deposit, a refund: whoever decided that needs no group.
    if not exists (select 1 from public.v_packaging_queue_products q where q.id = p_product_id) then
      raise exception 'Product % needs no card', p_product_id using errcode = 'PT409';
    end if;
  end if;

  v_added := array(select c.id from unnest(v_ids) as c(id) where c.id <> all (v_existing) order by 1);
  if cardinality(v_existing) + cardinality(v_added) not between 2 and 30 then
    raise exception 'A group has 2 to 30 cards; a single card is linked with cards save --link'
      using errcode = 'PT400';
  end if;
  if not coalesce(p_dry_run, false) and cardinality(v_added) > 0 then
    perform public.consume_agent_quota('links', cardinality(v_added));
    insert into public.product_card_options (product_id, packaged_product_id, agent_batch)
    select p_product_id, a.id, p_batch from unnest(v_added) as a(id);
  end if;
  return jsonb_build_object(
    'product_id', p_product_id, 'product_name', v_product.name,
    'dry_run', coalesce(p_dry_run, false), 'added', v_added,
    'already', array(select c.id from unnest(v_ids) as c(id) where c.id = any (v_existing) order by 1),
    'group_size', cardinality(v_existing) + cardinality(v_added));
end;
$$;

revoke all on function public.group_agent_cards(text, text[], text, boolean)
  from public, anon, authenticated;
grant execute on function public.group_agent_cards(text, text[], text, boolean) to service_role;

comment on function public.group_agent_cards(text, text[], text, boolean) is
  'Adds cards to the group of a store product (service_role only). Counts against the daily "links". Never touches a product that has its own card. Undone by undo_agent_card_batch(batch).';

-- ── Existing functions ──────────────────────────────────────────────────────
-- What merge_products has to remember for unmerge_product.
alter table public.product_merge_log
  add column card_options jsonb not null default '[]'::jsonb;

comment on column public.product_merge_log.card_options is
  'Options of the dropped product: [{card, batch, moved}]. moved = the survivor did not have that option before the merge.';

-- Each body is changed where it stands (the technique of 20260908162225), because
-- other migrations have patched some of them already. An anchor that is missing or
-- not unique stops the deploy.
do $patch$
declare
  v_patch record;
  v_definition text;
begin
  for v_patch in
    select * from (values
      -- An edited receipt gets new item rows, so a choice moves to the row that
      -- replaces its item, unless fewer units are left than were chosen.
      (1, 'public.save_receipt_bundle(jsonb,jsonb,jsonb,jsonb,jsonb,boolean)',
$a$  v_items_count integer;
$a$,
$b$  v_items_count integer;
  v_card_choices jsonb := '[]'::jsonb;
$b$),
      (2, 'public.save_receipt_bundle(jsonb,jsonb,jsonb,jsonb,jsonb,boolean)',
$a$    delete from public.items where receipt_id = v_receipt_id;
$a$,
$b$    select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) into v_card_choices
      from public.item_card_choices c
      join public.items i on i.id = c.item_id
     where i.receipt_id = v_receipt_id;
    delete from public.items where receipt_id = v_receipt_id;
$b$),
      (3, 'public.save_receipt_bundle(jsonb,jsonb,jsonb,jsonb,jsonb,boolean)',
$a$  select count(*) into v_items_count from public.items where receipt_id = v_receipt_id;
$a$,
$b$  insert into public.item_card_choices (item_id, packaged_product_id, qty, created_at)
  select i.id, c.packaged_product_id, c.qty, c.created_at
    from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as src(id text, replaces_item_id text)
    join public.items i on i.id = src.id
    join (
      select old.*, sum(old.qty) over (partition by old.item_id) as chosen_qty
        from jsonb_to_recordset(v_card_choices)
          as old(item_id text, packaged_product_id text, qty numeric, created_at timestamptz)
    ) c on c.item_id = src.replaces_item_id
   where c.chosen_qty <= i.qty;

  select count(*) into v_items_count from public.items where receipt_id = v_receipt_id;
$b$),

      -- A group is a decided state, like a card. Two groups are joined; a group
      -- against a card or against «Без упаковки» is a conflict for a person.
      (10, 'public.merge_products(text,text,boolean,jsonb)',
$a$  if (v_keep.packaged_product_id is not null or v_keep.packaging_not_applicable)
     and (v_drop.packaged_product_id is not null or v_drop.packaging_not_applicable)
     and v_keep.packaged_product_id is distinct from v_drop.packaged_product_id then
$a$,
$b$  if (v_keep.packaged_product_id is not null or v_keep.packaging_not_applicable
      or exists (select 1 from public.product_card_options o where o.product_id = p_keep_id))
     and (v_drop.packaged_product_id is not null or v_drop.packaging_not_applicable
      or exists (select 1 from public.product_card_options o where o.product_id = p_drop_id))
     and (v_keep.packaged_product_id is distinct from v_drop.packaged_product_id
      or v_keep.packaging_not_applicable <> v_drop.packaging_not_applicable) then
$b$),
      (11, 'public.merge_products(text,text,boolean,jsonb)',
$a$  v_log  public.product_merge_log%rowtype;
$a$,
$b$  v_log  public.product_merge_log%rowtype;
  v_card_options jsonb;
$b$),
      (12, 'public.merge_products(text,text,boolean,jsonb)',
$a$  -- 1. Rules first: their FK is ON DELETE CASCADE.
$a$,
$b$  select coalesce(jsonb_agg(jsonb_build_object(
           'card', o.packaged_product_id, 'batch', o.agent_batch,
           'moved', not exists (select 1 from public.product_card_options k
                                 where k.product_id = p_keep_id
                                   and k.packaged_product_id = o.packaged_product_id))), '[]'::jsonb)
    into v_card_options from public.product_card_options o where o.product_id = p_drop_id;
  insert into public.product_card_options (product_id, packaged_product_id, agent_batch)
  select p_keep_id, o.card, o.batch
    from jsonb_to_recordset(v_card_options) as o(card text, batch text, moved boolean)
   where o.moved;

  -- 1. Rules first: their FK is ON DELETE CASCADE.
$b$),
      (13, 'public.merge_products(text,text,boolean,jsonb)',
$a$price_ids, rule_keys, resolution
  ) values ($a$,
$b$price_ids, rule_keys, card_options, resolution
  ) values ($b$),
      (14, 'public.merge_products(text,text,boolean,jsonb)',
$a$    v_price_ids, v_rule_keys, p_resolution
$a$,
$b$    v_price_ids, v_rule_keys, v_card_options, p_resolution
$b$),
      (15, 'public.unmerge_product(bigint)',
$a$  insert into public.products select d.*;
$a$,
$b$  insert into public.products select d.*;
  delete from public.product_card_options kept
   using jsonb_to_recordset(v_log.card_options) as o(card text, moved boolean)
   where kept.product_id = v_log.keep_id and kept.packaged_product_id = o.card and o.moved;
  insert into public.product_card_options (product_id, packaged_product_id, agent_batch)
  select v_log.drop_id, o.card, o.batch
    from jsonb_to_recordset(v_log.card_options) as o(card text, batch text)
    join public.packaged_products c on c.id = o.card;
$b$),

      -- These two read products directly, not through the view above.
      (20, 'public.apply_packaging_exclusion_rule(boolean)',
$a$     where p.packaged_product_id is null
$a$,
$b$     where p.packaged_product_id is null
       and not exists (select 1 from public.product_card_options o where o.product_id = p.id)
$b$),
      (21, 'public.receipt_needs_packaging_cards(text)',
$a$      and p.packaged_product_id is null
$a$,
$b$      and p.packaged_product_id is null
      and not exists (select 1 from public.product_card_options o where o.product_id = p.id)
$b$),

      -- A single link would turn "one of these" into "usually this one".
      (30, 'public.save_agent_card(text,jsonb,text[],text,text,text,boolean)',
$a$      if v_product.packaged_product_id = v_card.id then
        v_already := v_already || v_product_id;
$a$,
$b$      if v_product.packaged_product_id = v_card.id or exists (
           select 1 from public.product_card_options o
            where o.product_id = v_product_id and o.packaged_product_id = v_card.id) then
        v_already := v_already || v_product_id;
$b$),
      (31, 'public.save_agent_card(text,jsonb,text[],text,text,text,boolean)',
$a$      elsif not exists (select 1 from public.v_packaging_link_targets t where t.id = v_product_id) then
$a$,
$b$      elsif exists (select 1 from public.product_card_options o where o.product_id = v_product_id) then
        raise exception 'Product % has a group of cards: save without the link, then add the card with cards group',
          v_product_id using errcode = 'PT409';
      elsif not exists (select 1 from public.v_packaging_link_targets t where t.id = v_product_id) then
$b$),
      (32, 'public.search_agent_cards(text,text,text,text,integer)',
$a$         (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'store', s.store)
                                    order by s.store, s.name), '[]'::jsonb)
            from public.products s where s.packaged_product_id = p.id)
$a$,
$b$         (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'store', s.store)
                                      || case when s.packaged_product_id is distinct from p.id
                                              then '{"one_of_group": true}'::jsonb else '{}'::jsonb end
                                    order by s.store, s.name), '[]'::jsonb)
            from public.products s
           where s.packaged_product_id = p.id or exists (
                   select 1 from public.product_card_options o
                    where o.product_id = s.id and o.packaged_product_id = p.id))
$b$),
      -- Its note is the list of candidates that a group is made from.
      (33, 'public.agent_products_without_card(text,text,text,date,text,integer,integer)',
$a$'on', x.created_at::date, 'url', x.url
             ) order by x.id desc) as lookups
$a$,
$b$'on', x.created_at::date, 'url', x.url
             ) || case when x.outcome = 'ambiguous' and x.note is not null
                       then jsonb_build_object('note', x.note) else '{}'::jsonb end
             order by x.id desc) as lookups
$b$),

      -- The groups of the batch go first, whole: what would be left of one after a
      -- person chose from it, or a single card of another batch, is not a group.
      (40, 'public.undo_agent_card_batch(text,boolean)',
$a$  v_completed   integer;
$a$,
$b$  v_completed   integer;
  v_group       record;
  v_group_ids   bigint[] := '{}';
  v_ungrouped   jsonb := '[]'::jsonb;
  v_groups_kept jsonb := '[]'::jsonb;
$b$),
      (41, 'public.undo_agent_card_batch(text,boolean)',
$a$  for v_card in
    select p.* from public.packaged_products p
$a$,
$b$  for v_group in
    select p.id, p.name,
           array_agg(o.id) filter (where o.agent_batch = p_batch) as batch_ids,
           array_agg(o.id) as all_ids,
           p.packaged_product_id is not null or exists (
             select 1 from public.items i
               join public.item_card_choices c on c.item_id = i.id
              where i.product_id = p.id) as in_use
      from public.product_card_options o
      join public.products p on p.id = o.product_id
     group by p.id
    having bool_or(o.agent_batch = p_batch)
     order by p.name, p.id
  loop
    if v_group.in_use then
      v_groups_kept := v_groups_kept || jsonb_build_object(
        'product_id', v_group.id, 'product_name', v_group.name, 'reason', 'chosen_by_hand');
      continue;
    end if;
    v_group_ids := v_group_ids || case
      when cardinality(v_group.all_ids) - cardinality(v_group.batch_ids) < 2
        then v_group.all_ids else v_group.batch_ids end;
    v_ungrouped := v_ungrouped || jsonb_build_object(
      'product_id', v_group.id, 'product_name', v_group.name);
    if not v_dry_run then
      insert into public.product_lookup_log (product_id, source, outcome, note)
      values (v_group.id, 'web', 'undone', 'Скасовано групу варіантів з пакета ' || p_batch);
    end if;
  end loop;

  for v_card in
    select p.* from public.packaged_products p
$b$),
      (42, 'public.undo_agent_card_batch(text,boolean)',
$a$      when exists (select 1 from public.agent_card_changes c
                    where c.packaged_product_id = v_card.id and c.batch <> p_batch)
$a$,
$b$      when exists (select 1 from public.product_card_options o
                    where o.packaged_product_id = v_card.id and o.id <> all (v_group_ids))
        or exists (select 1 from public.item_card_choices c where c.packaged_product_id = v_card.id)
        then 'in_a_group'
      when exists (select 1 from public.agent_card_changes c
                    where c.packaged_product_id = v_card.id and c.batch <> p_batch)
$b$),
      (43, 'public.undo_agent_card_batch(text,boolean)',
$a$      if v_reason <> 'changed_by_another_batch' then$a$,
$b$      if v_reason not in ('changed_by_another_batch', 'in_a_group') then$b$),
      (44, 'public.undo_agent_card_batch(text,boolean)',
$a$    delete from public.packaged_products where id = any (v_removed_ids);
$a$,
$b$    delete from public.product_card_options where id = any (v_group_ids);
    delete from public.packaged_products where id = any (v_removed_ids);
$b$),
      (45, 'public.undo_agent_card_batch(text,boolean)',
$a$    if jsonb_array_length(v_removed) + jsonb_array_length(v_unlinked) > 0 then
$a$,
$b$    if jsonb_array_length(v_removed) + jsonb_array_length(v_unlinked)
       + jsonb_array_length(v_ungrouped) > 0 then
$b$),
      (46, 'public.undo_agent_card_batch(text,boolean)',
$a$'kept', v_kept, 'unlinked', v_unlinked,
$a$,
$b$'kept', v_kept, 'unlinked', v_unlinked,
    'ungrouped', v_ungrouped, 'groups_kept', v_groups_kept,
$b$)
    ) as patch(position, function_name, anchor, replacement)
    order by patch.position
  loop
    v_definition := replace(
      pg_get_functiondef(v_patch.function_name::regprocedure), E'\r\n', E'\n');
    if (length(v_definition) - length(replace(v_definition, v_patch.anchor, '')))
       <> length(v_patch.anchor) then
      raise exception 'Patch % does not fit % exactly once', v_patch.position, v_patch.function_name;
    end if;
    execute replace(v_definition, v_patch.anchor, v_patch.replacement);
  end loop;
end;
$patch$;

comment on function public.merge_products(text, text, boolean, jsonb) is
  'Folds product p_drop_id into p_keep_id (same store, no conflicting code): re-points rules, prices and items, joins the groups of card options, keeps item taxonomy snapshots, deletes the row, logs it. p_dry_run (default true) writes nothing and lists conflicts; p_resolution settles them. Undo with unmerge_product(log_id).';
