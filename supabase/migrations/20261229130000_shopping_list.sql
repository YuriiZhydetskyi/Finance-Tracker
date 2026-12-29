-- Shared shopping list (ADR-0039): what to buy, where each kind of product is
-- preferred, when the stores are open, and the crossing off of items by receipts.
--
-- One long-lived list for everybody in the allowlist. The decision "what to buy
-- where, now" is made in packages/domain/src/shopping-*.ts; the database only
-- stores facts and returns them in one call, shopping_list_overview().

-- ── List items ──────────────────────────────────────────────────────────────
create table public.shopping_list_items (
  id                    text primary key,
  title                 text not null check (btrim(title) <> '' and length(title) <= 200),
  note                  text check (note is null or (btrim(note) <> '' and length(note) <= 1000)),
  quantity              numeric(10, 3) check (quantity is null or quantity > 0),
  unit                  public.product_unit,
  status                text not null default 'needed'
                          check (status in ('needed', 'waiting', 'bought', 'removed')),
  -- EUR, for one unit of target_price_basis ('package' = the price on the shelf).
  target_price          numeric(12, 2) check (target_price is null or target_price > 0),
  target_price_basis    text not null default 'package'
                          check (target_price_basis in ('package', 'kg', 'l', 'pcs')),
  preferred_store       text check (preferred_store is null or btrim(preferred_store) <> ''),

  -- What the item is tied to: any product of a family, one packaged product, or
  -- one store's product. At most one; none means free text.
  product_family_id     text references public.product_families(id) on delete set null,
  packaged_product_id   text references public.packaged_products(id) on delete set null,
  product_id            text references public.products(id) on delete set null,

  added_by              text not null default (auth.jwt() ->> 'email'),

  -- The status an undo returns to.
  previous_status       text check (previous_status in ('needed', 'waiting')),
  bought_at             timestamptz,
  bought_source         text check (bought_source in ('manual', 'receipt')),
  bought_by             text,
  -- The receipt, not its line: an edit deletes and re-inserts the lines.
  bought_receipt_id     text references public.receipts(id) on delete set null,
  -- Receipts the user said "no" to. They never cross this item off again.
  dismissed_receipt_ids text[] not null default '{}',

  created_at            timestamptz not null default now(),
  -- When it was last put back on the list, made urgent, or tied to another product.
  -- NULL = never. What was bought before that says nothing about the need now.
  reopened_at           timestamptz,
  updated_at            timestamptz not null default now(),

  constraint shopping_list_items_one_link
    check (num_nonnulls(product_family_id, packaged_product_id, product_id) <= 1),
  constraint shopping_list_items_unit_needs_quantity
    check (unit is null or quantity is not null),
  constraint shopping_list_items_bought_state
    check ((status = 'bought') = (bought_at is not null)
           and (bought_at is null) = (bought_source is null)),
  constraint shopping_list_items_undo_state
    check (status in ('needed', 'waiting') or previous_status is not null)
);

comment on table public.shopping_list_items is
  'The shared shopping list. status: needed | waiting (for a discount) | bought | removed. Rows are never deleted by the app. See ADR-0039.';

create index idx_shopping_list_items_status on public.shopping_list_items (status, bought_at desc);
create index idx_shopping_list_items_family
  on public.shopping_list_items (product_family_id) where product_family_id is not null;
create index idx_shopping_list_items_card
  on public.shopping_list_items (packaged_product_id) where packaged_product_id is not null;
create index idx_shopping_list_items_product
  on public.shopping_list_items (product_id) where product_id is not null;
create index idx_shopping_list_items_receipt
  on public.shopping_list_items (bought_receipt_id) where bought_receipt_id is not null;

-- ── Store preferences per product family ────────────────────────────────────
create table public.shopping_store_preferences (
  product_family_id text primary key references public.product_families(id) on delete cascade,
  -- First choice first.
  stores            text[] not null check (cardinality(stores) between 1 and 10),
  note              text check (note is null or (btrim(note) <> '' and length(note) <= 500)),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.shopping_store_preferences is
  'Where a kind of product is preferred, in order. Entered in the UI, never seeded: the repository is public.';

-- ── Opening hours ───────────────────────────────────────────────────────────
-- Wall-clock times in Europe/Berlin. closes_at 24:00 means midnight. A weekday
-- without a row is unknown, which is not the same as closed.
create table public.store_opening_hours (
  store      text not null check (btrim(store) <> ''),
  weekday    smallint not null check (weekday between 1 and 7),
  closed     boolean not null default false,
  opens_at   time,
  closes_at  time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (store, weekday),
  constraint store_opening_hours_times
    check (case when closed then opens_at is null and closes_at is null
                else opens_at is not null and closes_at is not null and opens_at < closes_at end)
);

comment on table public.store_opening_hours is
  'Weekly opening hours, Europe/Berlin wall clock, ISO weekday (1 = Monday). No row = unknown. Entered in the UI, never seeded.';

create table public.store_hours_exceptions (
  id         text primary key,
  -- NULL = every store (a public holiday). A row naming the store wins over it.
  store      text check (store is null or btrim(store) <> ''),
  date       date not null,
  closed     boolean not null default true,
  opens_at   time,
  closes_at  time,
  note       text check (note is null or (btrim(note) <> '' and length(note) <= 200)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint store_hours_exceptions_store_date_uniq unique nulls not distinct (store, date),
  constraint store_hours_exceptions_times
    check (case when closed then opens_at is null and closes_at is null
                else opens_at is not null and closes_at is not null and opens_at < closes_at end)
);

comment on table public.store_hours_exceptions is
  'One-off opening hours for a date (holidays, shortened days). store NULL applies to every store.';

-- ── Advice written by the assistant ─────────────────────────────────────────
create table public.shopping_advice (
  id          text primary key check (length(id) between 1 and 64),
  body        text not null check (btrim(body) <> '' and length(body) <= 4000),
  items       jsonb not null default '[]'::jsonb
                check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 100
                       and length(items::text) <= 20000),
  valid_until timestamptz not null,
  created_at  timestamptz not null default now()
);

comment on table public.shopping_advice is
  'Shopping advice saved by the agent (save_shopping_advice). Untrusted text: shown as plain text. The newest unexpired row is the current advice; only the last 30 are kept.';

create index idx_shopping_advice_created on public.shopping_advice (created_at desc);

-- ── updated_at, canonical store names ───────────────────────────────────────
create trigger trg_shopping_list_items_updated_at
  before update on public.shopping_list_items
  for each row execute function public.set_updated_at();
create trigger trg_shopping_store_preferences_updated_at
  before update on public.shopping_store_preferences
  for each row execute function public.set_updated_at();
create trigger trg_store_opening_hours_updated_at
  before update on public.store_opening_hours
  for each row execute function public.set_updated_at();
create trigger trg_store_hours_exceptions_updated_at
  before update on public.store_hours_exceptions
  for each row execute function public.set_updated_at();

-- Same rule as products.store and receipts.store (ADR-0033): whatever spelling is
-- typed, the canonical one is stored, so it can be compared with receipts.store.
create function public.canonicalize_shopping_store()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_store text;
  v_stores text[] := '{}';
begin
  if tg_table_name = 'shopping_list_items' then
    new.preferred_store := nullif(public.register_store_name(new.preferred_store), '');
  elsif tg_table_name = 'shopping_store_preferences' then
    foreach v_store in array coalesce(new.stores, '{}') loop
      v_store := public.register_store_name(v_store);
      if v_store <> '' and not (v_store = any (v_stores)) then
        v_stores := v_stores || v_store;
      end if;
    end loop;
    new.stores := v_stores;
  else
    new.store := nullif(public.register_store_name(new.store), '');
  end if;
  return new;
end;
$$;
revoke all on function public.canonicalize_shopping_store() from public, anon, authenticated;

create trigger trg_shopping_list_items_canonical_store
  before insert or update of preferred_store on public.shopping_list_items
  for each row when (new.preferred_store is not null)
  execute function public.canonicalize_shopping_store();
create trigger trg_shopping_store_preferences_canonical_store
  before insert or update of stores on public.shopping_store_preferences
  for each row execute function public.canonicalize_shopping_store();
create trigger trg_store_opening_hours_canonical_store
  before insert or update of store on public.store_opening_hours
  for each row execute function public.canonicalize_shopping_store();
create trigger trg_store_hours_exceptions_canonical_store
  before insert or update of store on public.store_hours_exceptions
  for each row when (new.store is not null)
  execute function public.canonicalize_shopping_store();

-- ── Row-level security ──────────────────────────────────────────────────────
alter table public.shopping_list_items        enable row level security;
alter table public.shopping_store_preferences enable row level security;
alter table public.store_opening_hours        enable row level security;
alter table public.store_hours_exceptions     enable row level security;
alter table public.shopping_advice            enable row level security;

revoke all on public.shopping_list_items, public.shopping_store_preferences,
  public.store_opening_hours, public.store_hours_exceptions, public.shopping_advice
  from public, anon, authenticated;
-- No delete on the list: "removed" is a status, so it can be undone.
grant select, insert, update on public.shopping_list_items to authenticated;
grant select, insert, update, delete on public.shopping_store_preferences,
  public.store_opening_hours, public.store_hours_exceptions to authenticated;
grant select on public.shopping_advice to authenticated;
grant all on public.shopping_list_items, public.shopping_store_preferences,
  public.store_opening_hours, public.store_hours_exceptions, public.shopping_advice
  to service_role;

create policy allowlist_select_shopping_list_items on public.shopping_list_items
  for select to authenticated
  using ((select public.is_allowed_user()));
-- added_by is who added it, not who somebody says added it.
create policy allowlist_insert_shopping_list_items on public.shopping_list_items
  for insert to authenticated
  with check ((select public.is_allowed_user()) and added_by = (select auth.jwt() ->> 'email'));
create policy allowlist_update_shopping_list_items on public.shopping_list_items
  for update to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));

create policy allowlist_all_shopping_store_preferences on public.shopping_store_preferences
  for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));
create policy allowlist_all_store_opening_hours on public.store_opening_hours
  for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));
create policy allowlist_all_store_hours_exceptions on public.store_hours_exceptions
  for all to authenticated
  using ((select public.is_allowed_user()))
  with check ((select public.is_allowed_user()));
create policy allowlist_select_shopping_advice on public.shopping_advice
  for select to authenticated
  using ((select public.is_allowed_user()));

-- ── What was bought, and what an open item can match ────────────────────────
-- items, not product_prices: only the line knows its quantity (a fractional one
-- means a price per kilogram) and its family snapshot, and a line without a
-- product still counts for a family. A positive total leaves out refunds,
-- coupons, cancellations (zero rows, ADR-0014) and fully discounted lines.
create view public.v_shopping_purchase_lines
with (security_invoker = on) as
select i.id                                               as line_id,
       i.receipt_id,
       r.date                                             as purchased_on,
       r.time                                             as purchased_time,
       r.created_at                                       as receipt_created_at,
       r.store,
       r.currency,
       i.product_id,
       p.packaged_product_id,
       coalesce(i.product_family_id, p.product_family_id) as product_family_id,
       i.product_name,
       i.qty,
       i.unit_price_orig,
       i.discount_orig,
       coalesce(c.package_size, p.unit_size)              as package_size,
       case when c.package_size is not null then c.package_unit
            when p.unit_size is not null then p.unit end  as package_unit
  from public.items i
  join public.receipts r on r.id = i.receipt_id
  left join public.products p on p.id = i.product_id
  left join public.packaged_products c on c.id = p.packaged_product_id
 where i.total_orig > 0
   and i.unit_price_orig > i.discount_orig
   and not public.is_deposit_product(i.category, i.product_name);

revoke all on public.v_shopping_purchase_lines from public, anon, authenticated;
grant select on public.v_shopping_purchase_lines to authenticated, service_role;

comment on view public.v_shopping_purchase_lines is
  'Receipt lines that are real purchases at a real price: positive total, no deposits. Subject to caller RLS.';

-- kind says how strong a match on that key is: 'product', 'card' and 'family' are
-- what the item is tied to; 'related' is only the same family as the tied product.
create view public.v_shopping_list_targets
with (security_invoker = on) as
select l.id as list_item_id, 'product'::text as kind, l.product_id as target_id
  from public.shopping_list_items l
 where l.status in ('needed', 'waiting') and l.product_id is not null
union all
select l.id, 'card', coalesce(l.packaged_product_id, p.packaged_product_id)
  from public.shopping_list_items l
  left join public.products p on p.id = l.product_id
 where l.status in ('needed', 'waiting')
   and coalesce(l.packaged_product_id, p.packaged_product_id) is not null
union all
select l.id, 'family', l.product_family_id
  from public.shopping_list_items l
 where l.status in ('needed', 'waiting') and l.product_family_id is not null
union all
select l.id, 'related', coalesce(p.product_family_id, c.product_family_id)
  from public.shopping_list_items l
  left join public.products p on p.id = l.product_id
  left join public.packaged_products c
    on c.id = coalesce(l.packaged_product_id, p.packaged_product_id)
 where l.status in ('needed', 'waiting')
   and l.product_family_id is null
   and coalesce(p.product_family_id, c.product_family_id) is not null;

revoke all on public.v_shopping_list_targets from public, anon, authenticated;
grant select on public.v_shopping_list_targets to authenticated, service_role;

comment on view public.v_shopping_list_targets is
  'What each open list item can match on a receipt: its product, card or family, and (kind = related) the family of a tied product.';

-- Every open item that a receipt may have settled. is_automatic = safe to cross
-- off without asking: the very product or card, or any product of the family when
-- the item is simply needed. The rest is a question for the user: a family match
-- while waiting for a discount, or a different product of the same family.
--
-- Automatic also needs the purchase itself to be no earlier than the moment the
-- item was opened (added, or reopened), at the minute precision of a receipt:
-- whoever adds milk in the evening needs it despite the morning's shopping, no
-- matter when that receipt gets scanned. A receipt of the same day without a time
-- could be either, so it counts from midnight, which makes it a question.
-- Nothing already saved when an item was reopened is even asked about: whoever put
-- it back on the list has just answered that.
create function public.shopping_receipt_matches(p_receipt_ids text[] default null)
returns table (
  list_item_id text,
  item_status  text,
  receipt_id   text,
  purchased_on date,
  store        text,
  product_name text,
  is_automatic boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  -- One pass over the purchases, then one hash join per key. A single join on
  -- "whichever id this target has" would compare every item with every line.
  with lines as materialized (
    select v.*
      from public.v_shopping_purchase_lines v
     where (p_receipt_ids is null or v.receipt_id = any (p_receipt_ids))
       and v.purchased_on >= (select min((coalesce(o.reopened_at, o.created_at)
                                            at time zone 'Europe/Berlin')::date)
                                from public.shopping_list_items o
                               where o.status in ('needed', 'waiting'))
  ),
  -- Punched in and voided on the same receipt: nothing was bought.
  voided as materialized (
    select i.receipt_id, coalesce(i.product_id, i.product_name) as product
      from public.items i
     where i.receipt_id in (select v.receipt_id from lines v)
     group by i.receipt_id, coalesce(i.product_id, i.product_name)
    having sum(i.total_orig) <= 0
  ),
  targets as materialized (
    select t.kind, t.target_id, l.id as list_item_id, l.status as item_status,
           coalesce(l.reopened_at, l.created_at) as opened_at, l.reopened_at,
           l.dismissed_receipt_ids
      from public.v_shopping_list_targets t
      join public.shopping_list_items l on l.id = t.list_item_id
  ),
  candidates as (
    select t.*, v.* from targets t join lines v on v.product_id = t.target_id
     where t.kind = 'product'
    union all
    select t.*, v.* from targets t join lines v on v.packaged_product_id = t.target_id
     where t.kind = 'card'
    union all
    select t.*, v.* from targets t join lines v on v.product_family_id = t.target_id
     where t.kind in ('family', 'related')
  ),
  matched as (
    select c.list_item_id, c.item_status, c.receipt_id, c.purchased_on, c.store, c.product_name,
           c.line_id,
           c.receipt_created_at >= c.opened_at
             and (c.purchased_on + coalesce(c.purchased_time, time '00:00'))
                   at time zone 'Europe/Berlin' >= date_trunc('minute', c.opened_at)
             and (c.kind in ('product', 'card') or (c.kind = 'family' and c.item_status = 'needed'))
             as is_automatic
      from candidates c
     where c.purchased_on >= (c.opened_at at time zone 'Europe/Berlin')::date
       and (c.reopened_at is null or c.receipt_created_at >= c.reopened_at)
       and not (c.receipt_id = any (c.dismissed_receipt_ids))
       and not exists (
         select 1 from voided x
          where x.receipt_id = c.receipt_id
            and x.product = coalesce(c.product_id, c.product_name))
  )
  select distinct on (m.list_item_id, m.receipt_id)
         m.list_item_id, m.item_status, m.receipt_id, m.purchased_on, m.store, m.product_name,
         m.is_automatic
    from matched m
   order by m.list_item_id, m.receipt_id, m.is_automatic desc, m.line_id;
$$;

revoke all on function public.shopping_receipt_matches(text[]) from public, anon, authenticated;
grant execute on function public.shopping_receipt_matches(text[]) to authenticated, service_role;

comment on function public.shopping_receipt_matches(text[]) is
  'Open list items matched by receipts dated on or after the day (Europe/Berlin) the item was added or reopened, minus the receipts the user dismissed. is_automatic only when the purchase moment is not before that. NULL = all receipts. Subject to caller RLS.';

-- ── Crossing off ────────────────────────────────────────────────────────────
create function public.cross_off_shopping_items(p_receipt_ids text[])
returns integer
language sql
volatile
security invoker
set search_path = ''
as $$
  with chosen as (
    select distinct on (m.list_item_id) m.list_item_id, m.item_status, m.receipt_id
      from public.shopping_receipt_matches(p_receipt_ids) m
     where m.is_automatic
     order by m.list_item_id, m.purchased_on, m.receipt_id
  ),
  crossed as (
    update public.shopping_list_items l
       set status = 'bought',
           previous_status = l.status,
           bought_at = now(),
           bought_source = 'receipt',
           bought_by = null,
           bought_receipt_id = c.receipt_id
      from chosen c
     where l.id = c.list_item_id
       -- Re-checked on the locked row: the other person may have changed it.
       and l.status = c.item_status
       and not (c.receipt_id = any (l.dismissed_receipt_ids))
    returning 1
  )
  select count(*)::integer from crossed;
$$;

revoke all on function public.cross_off_shopping_items(text[]) from public, anon, authenticated;
grant execute on function public.cross_off_shopping_items(text[]) to authenticated, service_role;

comment on function public.cross_off_shopping_items(text[]) is
  'Marks open list items bought where the given receipts are an automatic match. Idempotent. Returns the number of items crossed off.';

create function public.cross_off_shopping_items_on_purchase()
returns trigger
language plpgsql
security invoker
set search_path = ''
-- Waiting for a list row the other person is editing must not hold a receipt up.
set lock_timeout = '2s'
as $$
declare
  v_receipt_ids text[];
begin
  -- The list is a convenience, the receipt is the record: whatever goes wrong
  -- here is a warning, and shopping_list_overview() still suggests the match.
  begin
    if not exists (select 1 from public.shopping_list_items where status in ('needed', 'waiting')) then
      return null;
    end if;
    if tg_table_name = 'receipts' then
      v_receipt_ids := array[new.id];
    elsif tg_table_name = 'items' then
      v_receipt_ids := array[new.receipt_id];
    else
      select array_agg(distinct i.receipt_id) into v_receipt_ids
        from public.items i
        join public.receipts r on r.id = i.receipt_id
       where i.product_id = new.id
         and r.date >= (select min(coalesce(l.reopened_at, l.created_at)
                                     at time zone 'Europe/Berlin')::date
                          from public.shopping_list_items l
                         where l.status in ('needed', 'waiting'));
    end if;
    if v_receipt_ids is not null then
      perform public.cross_off_shopping_items(v_receipt_ids);
    end if;
  exception when others then
    raise warning 'shopping list: crossing off after % on % failed: % (%)',
      tg_op, tg_table_name, sqlerrm, sqlstate;
  end;
  return null;
end;
$$;
revoke all on function public.cross_off_shopping_items_on_purchase() from public, anon, authenticated;

-- Deferred to commit, once per receipt. save_receipt_bundle and both import
-- finalizers write the receipt first and its lines after it (the finalizers one by
-- one), so only at commit is the receipt complete, voided lines included.
-- An edit updates the receipt row in the same transaction, so it is covered too.
create constraint trigger trg_receipts_cross_off_shopping
  after insert or update of date, time on public.receipts
  deferrable initially deferred
  for each row execute function public.cross_off_shopping_items_on_purchase();

-- A line re-pointed later: a correction, a merge of duplicate products.
create constraint trigger trg_items_cross_off_shopping
  after update of product_id, product_family_id on public.items
  deferrable initially deferred
  for each row
  when (new.product_id is distinct from old.product_id
        or new.product_family_id is distinct from old.product_family_id)
  execute function public.cross_off_shopping_items_on_purchase();

-- A product identified after the receipt was saved: it got its card or its family.
create constraint trigger trg_products_cross_off_shopping
  after update of packaged_product_id, product_family_id on public.products
  deferrable initially deferred
  for each row
  when (new.packaged_product_id is distinct from old.packaged_product_id
        or new.product_family_id is distinct from old.product_family_id)
  execute function public.cross_off_shopping_items_on_purchase();

-- ── Merging duplicate products keeps the list's links ───────────────────────
-- merge_products deletes a products row; without this the link would silently
-- become NULL. Derived from the current body instead of copied (the technique of
-- 20260908162225), so other migrations can add their own table the same way.
do $$
declare
  v_function regprocedure := 'public.merge_products(text,text,boolean,jsonb)'::regprocedure;
  v_definition text := replace(pg_get_functiondef(v_function), E'\r\n', E'\n');
  v_anchor text := E'  update public.product_match_rules set product_id = p_keep_id where product_id = p_drop_id;\n';
begin
  if position(v_anchor in v_definition) = 0 then
    raise exception 'Could not locate the rules update in %', v_function::text;
  end if;
  execute replace(v_definition, v_anchor, v_anchor
    || E'  update public.shopping_list_items set product_id = p_keep_id where product_id = p_drop_id;\n');
end;
$$;

-- ── Changes to a list item ──────────────────────────────────────────────────
-- Field by field with compare-and-set: p_expected holds the values the editor
-- started from. Two people changing different fields both succeed; the same field
-- changed under the editor is refused (HTTP 409) instead of overwritten.
create function public.update_shopping_item(
  p_id       text,
  p_changes  jsonb,
  p_expected jsonb default '{}'::jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.shopping_list_items%rowtype;
  v_current jsonb;
  v_changes jsonb := p_changes;
  v_expected jsonb := coalesce(p_expected, '{}'::jsonb);
  v_key text;
  v_is_reopened boolean;
begin
  if jsonb_typeof(p_changes) is distinct from 'object'
     or jsonb_typeof(v_expected) <> 'object' then
    raise exception 'update_shopping_item: p_changes and p_expected must be JSON objects'
      using errcode = '22023';
  end if;

  select * into v_row from public.shopping_list_items where id = p_id for update;
  if not found then
    raise exception 'Shopping list item not found' using errcode = 'P0002';
  end if;
  v_current := to_jsonb(v_row);

  -- The overview shows canonical store names, and the row may still hold the name
  -- from before a rename in the registry; a repeated request carries what was typed.
  v_current := v_current || jsonb_build_object(
    'preferred_store', nullif(public.canonical_store_name(v_row.preferred_store), ''));
  if v_changes ? 'preferred_store' then
    v_changes := v_changes || jsonb_build_object(
      'preferred_store', nullif(public.canonical_store_name(v_changes ->> 'preferred_store'), ''));
  end if;
  if v_expected ? 'preferred_store' then
    v_expected := v_expected || jsonb_build_object(
      'preferred_store', nullif(public.canonical_store_name(v_expected ->> 'preferred_store'), ''));
  end if;

  for v_key in select jsonb_object_keys(v_changes) loop
    if v_key <> all (array['title', 'note', 'quantity', 'unit', 'status', 'target_price',
                           'target_price_basis', 'preferred_store', 'product_family_id',
                           'packaged_product_id', 'product_id']) then
      raise exception 'update_shopping_item: field % cannot be changed', v_key using errcode = '22023';
    end if;
    if v_expected ? v_key
       and (v_current -> v_key) is distinct from (v_expected -> v_key)
       and (v_current -> v_key) is distinct from (v_changes -> v_key) then
      raise exception 'Shopping list item was changed by someone else'
        using errcode = 'PT409', detail = v_key;
    end if;
  end loop;

  if v_changes ? 'status' then
    if coalesce(v_changes ->> 'status', '') not in ('needed', 'waiting') then
      raise exception 'update_shopping_item: use apply_shopping_item_action to buy or remove'
        using errcode = '22023';
    end if;
    if v_row.status not in ('needed', 'waiting') then
      raise exception 'Shopping list item is no longer open' using errcode = 'PT409', detail = 'status';
    end if;
  end if;

  -- Compared with the stored values, so a repeated request does not reopen it again.
  -- A merge of duplicate products moves product_id too, but not through here: it is
  -- still the same thing to buy.
  v_is_reopened :=
    (v_changes ->> 'status' = 'needed' and v_row.status = 'waiting')
    or (v_changes ? 'product_family_id'
        and v_changes ->> 'product_family_id' is distinct from v_row.product_family_id)
    or (v_changes ? 'packaged_product_id'
        and v_changes ->> 'packaged_product_id' is distinct from v_row.packaged_product_id)
    or (v_changes ? 'product_id'
        and v_changes ->> 'product_id' is distinct from v_row.product_id);

  v_row := jsonb_populate_record(v_row, v_changes);
  update public.shopping_list_items set
    title = btrim(v_row.title),
    note = nullif(btrim(v_row.note), ''),
    quantity = v_row.quantity,
    unit = v_row.unit,
    status = v_row.status,
    target_price = v_row.target_price,
    target_price_basis = v_row.target_price_basis,
    preferred_store = nullif(btrim(v_row.preferred_store), ''),
    product_family_id = v_row.product_family_id,
    packaged_product_id = v_row.packaged_product_id,
    product_id = v_row.product_id,
    reopened_at = case when v_is_reopened then now() else v_row.reopened_at end
  where id = p_id;
end;
$$;

revoke all on function public.update_shopping_item(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.update_shopping_item(text, jsonb, jsonb) to authenticated, service_role;

comment on function public.update_shopping_item(text, jsonb, jsonb) is
  'Changes only the given fields of a list item. A field whose current value differs from p_expected raises PT409 (HTTP 409) and nothing is written; store names are compared in their canonical form. waiting -> needed and another product link set reopened_at.';

-- Every action is idempotent: a repeated tap, or the same tap by both people,
-- changes nothing the second time.
create function public.apply_shopping_item_action(
  p_id         text,
  p_action     text,
  p_receipt_id text default null
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.shopping_list_items%rowtype;
begin
  select * into v_row from public.shopping_list_items where id = p_id for update;
  if not found then
    raise exception 'Shopping list item not found' using errcode = 'P0002';
  end if;

  case p_action
    when 'buy' then
      if v_row.status in ('needed', 'waiting') then
        update public.shopping_list_items
           set status = 'bought', previous_status = v_row.status, bought_at = now(),
               bought_source = 'manual', bought_by = auth.jwt() ->> 'email',
               bought_receipt_id = p_receipt_id
         where id = p_id;
      end if;
    when 'remove' then
      if v_row.status in ('needed', 'waiting') then
        update public.shopping_list_items
           set status = 'removed', previous_status = v_row.status
         where id = p_id;
      end if;
    when 'restore' then
      if v_row.status in ('bought', 'removed') then
        update public.shopping_list_items
           set status = v_row.previous_status, previous_status = null, bought_at = null,
               bought_source = null, bought_by = null, bought_receipt_id = null,
               reopened_at = now(),
               dismissed_receipt_ids = case
                 when v_row.bought_receipt_id is null
                      or v_row.bought_receipt_id = any (v_row.dismissed_receipt_ids)
                   then v_row.dismissed_receipt_ids
                 else v_row.dismissed_receipt_ids || v_row.bought_receipt_id
               end
         where id = p_id;
      end if;
    when 'dismiss' then
      if p_receipt_id is null then
        raise exception 'apply_shopping_item_action: dismiss needs a receipt' using errcode = '22023';
      end if;
      -- Older matches go with it, otherwise the next one would pop up at once.
      update public.shopping_list_items
         set dismissed_receipt_ids = v_row.dismissed_receipt_ids || array(
               select m.receipt_id
                 from public.shopping_receipt_matches(null) m
                where m.list_item_id = p_id
                  and m.purchased_on <= (select r.date from public.receipts r where r.id = p_receipt_id))
       where id = p_id;
    else
      raise exception 'apply_shopping_item_action: unknown action %', p_action using errcode = '22023';
  end case;

  return (select l.status from public.shopping_list_items l where l.id = p_id);
end;
$$;

revoke all on function public.apply_shopping_item_action(text, text, text) from public, anon, authenticated;
grant execute on function public.apply_shopping_item_action(text, text, text) to authenticated, service_role;

comment on function public.apply_shopping_item_action(text, text, text) is
  'buy | remove | restore | dismiss. restore undoes buy or remove and remembers the receipt that had crossed the item off, so it cannot do so again. dismiss answers "no" to a suggested purchase. Returns the resulting status.';

-- ── Suggestions while typing ────────────────────────────────────────────────
create function public.search_shopping_products(p_query text, p_limit integer default 12)
returns table (
  kind              text,
  target_id         text,
  name              text,
  brand             text,
  store             text,
  family_name       text,
  purchases_count   integer,
  last_purchased_on date
)
language sql
stable
security invoker
set search_path = ''
as $$
  with tokens as (
    select t.token
      from unnest(string_to_array(public.normalize_product_search(p_query), ' ')) as t(token)
     where t.token <> ''
  ),
  lines as materialized (
    select v.product_id, v.packaged_product_id, v.product_family_id, v.purchased_on
      from public.v_shopping_purchase_lines v
     where exists (select 1 from tokens)
  ),
  family_documents as (
    select f.id, f.name_uk, public.normalize_product_search(concat_ws(' ',
             f.name_uk, f.name_en, f.name_de, array_to_string(f.aliases, ' '),
             (select string_agg(concat_ws(' ', x.name_uk, x.name_en, x.name_de,
                                          array_to_string(x.aliases, ' ')), ' ')
                from public.product_variants x where x.family_id = f.id))) as document
      from public.product_families f
  ),
  bought as (
    select 'family' as kind, 1 as kind_rank, fd.id as target_id, fd.name_uk as name,
           null::text as brand, null::text as store, null::text as family_name, fd.document,
           count(*)::integer as purchases_count, max(l.purchased_on) as last_purchased_on
      from lines l
      join family_documents fd on fd.id = l.product_family_id
     group by fd.id, fd.name_uk, fd.document
    union all
    select 'card', 2, c.id, c.name, c.brand, null, fd.name_uk,
           concat_ws(' ', public.normalize_product_search(concat_ws(' ', c.brand, c.name)), fd.document),
           count(*)::integer, max(l.purchased_on)
      from lines l
      join public.packaged_products c on c.id = l.packaged_product_id
      left join family_documents fd on fd.id = c.product_family_id
     group by c.id, c.name, c.brand, fd.name_uk, fd.document
    union all
    -- A store row that has a card is offered as the card.
    select 'product', 3, p.id, p.name, p.brand, p.store, fd.name_uk,
           concat_ws(' ', public.normalize_product_search(concat_ws(' ', p.brand, p.name, p.store)), fd.document),
           count(*)::integer, max(l.purchased_on)
      from lines l
      join public.products p on p.id = l.product_id
      left join family_documents fd on fd.id = p.product_family_id
     where p.packaged_product_id is null
     group by p.id, p.name, p.brand, p.store, fd.name_uk, fd.document
  ),
  ranked as (
    select b.*, row_number() over (
             partition by b.kind
             order by (strpos(public.normalize_product_search(b.name),
                              public.normalize_product_search(p_query)) = 1) desc,
                      b.purchases_count desc, b.last_purchased_on desc, b.name, b.target_id) as position
      from bought b
     where exists (select 1 from tokens)
       -- strpos, not LIKE: typed %, _ and backslashes stay literal.
       and not exists (select 1 from tokens t where strpos(b.document, t.token) = 0)
  )
  select r.kind, r.target_id, r.name, r.brand, r.store, r.family_name,
         r.purchases_count, r.last_purchased_on
    from ranked r
   where r.position <= case r.kind when 'family' then 4 else 6 end
   order by r.kind_rank, r.position
   limit least(greatest(coalesce(p_limit, 12), 0), 50);
$$;

revoke all on function public.search_shopping_products(text, integer) from public, anon, authenticated;
grant execute on function public.search_shopping_products(text, integer) to authenticated, service_role;

comment on function public.search_shopping_products(text, integer) is
  'Families, cards and store products already bought that match every typed word (uk/en/de names and aliases), families first. Subject to caller RLS.';

-- ── The whole page in one call ──────────────────────────────────────────────
create function public.shopping_list_overview()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with recently_bought as (
    select l.id from public.shopping_list_items l
     where l.status = 'bought' and l.bought_at >= now() - interval '14 days'
     order by l.bought_at desc
     limit 50
  ),
  listed as (
    select l.*, p.name as product_name, p.store as product_store,
           c.name as card_name,
           coalesce(l.product_family_id, p.product_family_id, c.product_family_id) as family_id
      from public.shopping_list_items l
      left join public.products p on p.id = l.product_id
      left join public.packaged_products c
        on c.id = coalesce(l.packaged_product_id, p.packaged_product_id)
     where l.status in ('needed', 'waiting') or l.id in (select b.id from recently_bought b)
  ),
  lines as materialized (
    select * from public.v_shopping_purchase_lines
  ),
  targets as materialized (
    select * from public.v_shopping_list_targets
  ),
  -- UNION removes the line that matches both as the product and through its card.
  price_lines as (
    select t.list_item_id, v.* from targets t join lines v on v.product_id = t.target_id
     where t.kind = 'product'
    union
    select t.list_item_id, v.* from targets t join lines v on v.packaged_product_id = t.target_id
     where t.kind = 'card'
    union
    select t.list_item_id, v.* from targets t join lines v on v.product_family_id = t.target_id
     where t.kind = 'family'
  ),
  dated_prices as (
    select pl.*,
           -- One fractional quantity is enough: a product sold by weight can also
           -- land on exactly one kilogram.
           bool_or(pl.qty <> trunc(pl.qty)) over (
             partition by pl.list_item_id, coalesce(pl.product_id, pl.product_name)) as sold_by_weight,
           row_number() over (
             partition by pl.list_item_id, pl.store, coalesce(pl.product_id, pl.product_name)
             order by pl.purchased_on desc, pl.purchased_time desc nulls last,
                      pl.receipt_created_at desc, pl.unit_price_orig desc, pl.line_id) as recency
      from price_lines pl
  ),
  latest_prices as (
    select d.*, row_number() over (
             partition by d.list_item_id, d.store
             order by d.purchased_on desc, d.purchased_time desc nulls last,
                      d.receipt_created_at desc, d.line_id) as store_position
      from dated_prices d
     where d.recency = 1
  ),
  suggestions as (
    select distinct on (m.list_item_id)
           m.list_item_id, m.receipt_id, m.purchased_on, m.store, m.product_name
      from public.shopping_receipt_matches(null) m
     order by m.list_item_id, m.purchased_on desc, m.receipt_id desc
  )
  select jsonb_build_object(
    'generated_at', now(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id,
        'title', l.title,
        'note', l.note,
        'quantity', l.quantity,
        'unit', l.unit,
        'status', l.status,
        'previous_status', l.previous_status,
        'target_price', l.target_price,
        'target_price_basis', l.target_price_basis,
        'preferred_store', nullif(public.canonical_store_name(l.preferred_store), ''),
        'product_family_id', l.product_family_id,
        'packaged_product_id', l.packaged_product_id,
        'product_id', l.product_id,
        'link', case
          when l.product_id is not null then jsonb_build_object(
            'kind', 'product', 'name', l.product_name, 'store', l.product_store)
          when l.packaged_product_id is not null then jsonb_build_object(
            'kind', 'card', 'name', l.card_name, 'store', null)
          when l.product_family_id is not null then jsonb_build_object(
            'kind', 'family', 'name', f.name_uk, 'store', null)
        end,
        'family_id', l.family_id,
        'family_name', f.name_uk,
        'added_by', l.added_by,
        'created_at', l.created_at,
        'updated_at', l.updated_at,
        'bought_at', l.bought_at,
        'bought_source', l.bought_source,
        'bought_by', l.bought_by,
        'bought_receipt', (
          select jsonb_build_object('id', r.id, 'store', r.store, 'date', r.date)
            from public.receipts r where r.id = l.bought_receipt_id),
        'suggested_purchase', (
          select jsonb_build_object('receipt_id', s.receipt_id, 'store', s.store,
                                    'date', s.purchased_on, 'product_name', s.product_name)
            from suggestions s where s.list_item_id = l.id),
        'prices', coalesce((
          select jsonb_agg(jsonb_build_object(
            'store', lp.store,
            'product_id', lp.product_id,
            'product_name', lp.product_name,
            'receipt_id', lp.receipt_id,
            'date', lp.purchased_on,
            'unit_price', lp.unit_price_orig,
            'paid_unit_price', lp.unit_price_orig - lp.discount_orig,
            'currency', lp.currency,
            'sold_by_weight', lp.sold_by_weight,
            'package_size', lp.package_size,
            'package_unit', lp.package_unit
          ) order by lp.purchased_on desc, lp.store, lp.product_name)
            from latest_prices lp
           where lp.list_item_id = l.id and lp.store_position <= 3), '[]'::jsonb)
      ) order by l.created_at desc, l.id desc)
        from listed l
        left join public.product_families f on f.id = l.family_id), '[]'::jsonb),
    'preferences', coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_family_id', sp.product_family_id,
        'family_name', f.name_uk,
        'stores', array(select public.canonical_store_name(s.store)
                          from unnest(sp.stores) with ordinality as s(store, position)
                         order by s.position),
        'note', sp.note,
        'updated_at', sp.updated_at
      ) order by f.name_uk)
        from public.shopping_store_preferences sp
        join public.product_families f on f.id = sp.product_family_id), '[]'::jsonb),
    'opening_hours', coalesce((
      select jsonb_agg(jsonb_build_object(
        'store', public.canonical_store_name(h.store), 'weekday', h.weekday, 'closed', h.closed,
        'opens_at', left(h.opens_at::text, 5), 'closes_at', left(h.closes_at::text, 5)
      ) order by h.store, h.weekday)
        from public.store_opening_hours h), '[]'::jsonb),
    'hours_exceptions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'store', nullif(public.canonical_store_name(e.store), ''), 'date', e.date, 'closed', e.closed,
        'opens_at', left(e.opens_at::text, 5), 'closes_at', left(e.closes_at::text, 5), 'note', e.note
      ) order by e.date, e.store nulls first)
        from public.store_hours_exceptions e
       where e.date >= (now() at time zone 'Europe/Berlin')::date), '[]'::jsonb),
    'stores', coalesce((
      select jsonb_agg(known.store order by known.receipts_count desc, known.store)
        from (select r.store, count(*) as receipts_count
                from public.receipts r
               where r.date >= (now() at time zone 'Europe/Berlin')::date - 365
                 and btrim(r.store) <> ''
               group by r.store
               order by count(*) desc, r.store
               limit 60) known), '[]'::jsonb),
    'advice', (
      select jsonb_build_object('id', a.id, 'body', a.body, 'items', a.items,
                                'valid_until', a.valid_until, 'created_at', a.created_at)
        from public.shopping_advice a
       where a.valid_until > now()
       order by a.created_at desc, a.id desc
       limit 1)
  );
$$;

revoke all on function public.shopping_list_overview() from public, anon, authenticated;
grant execute on function public.shopping_list_overview() to authenticated, service_role;

comment on function public.shopping_list_overview() is
  'Everything the shopping list page and the agent need: open and recently bought items with the last known prices per store, store preferences, opening hours, current advice. Prices are facts as printed; comparing them per kg/l/piece is packages/domain/src/shopping-price.ts. Subject to caller RLS.';

-- ── Advice from the agent ───────────────────────────────────────────────────
create function public.save_shopping_advice(
  p_id          text,
  p_body        text,
  p_valid_until timestamptz,
  p_items       jsonb default '[]'::jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- A repeated call with the same id replaces that advice. Prices and hours age,
  -- so nothing stays current for longer than a month.
  insert into public.shopping_advice (id, body, items, valid_until)
  values (p_id, btrim(p_body), coalesce(p_items, '[]'::jsonb),
          least(coalesce(p_valid_until, now() + interval '3 days'), now() + interval '31 days'))
  on conflict (id) do update
     set body = excluded.body, items = excluded.items,
         valid_until = excluded.valid_until, created_at = now();

  delete from public.shopping_advice a
   where a.id not in (select k.id from public.shopping_advice k
                       order by k.created_at desc, k.id desc limit 30);
end;
$$;

revoke all on function public.save_shopping_advice(text, text, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_shopping_advice(text, text, timestamptz, jsonb) to service_role;

comment on function public.save_shopping_advice(text, text, timestamptz, jsonb) is
  'Stores the current shopping advice (service_role only). p_items: array of { "text", "item_id"?, "store"? }. Keeps the last 30 rows.';
