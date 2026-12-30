-- The agent door (ADR-0037): what an unattended Claude run may do with the app.
--
-- The run holds one secret, an `fta_` token, and talks only to the agent-api Edge
-- Function. The function authenticates the token by its SHA-256 hash (the pattern of
-- email_import_sources, ADR-0029) and calls the RPCs below with the service_role
-- key. Everything the run reads (mails, scans, web pages) is untrusted, so the
-- limits that matter are enforced here and not in the instructions given to Claude:
--
--   * nothing here deletes a receipt, an item or a store product;
--   * a value already on a card is never replaced, only empty fields are filled;
--   * only documents meant for the agent are open to it, never a browser upload;
--   * every kind of write has a daily cap in number and size, uploads also in total;
--   * every card write is journalled, so one batch can be undone without touching
--     a card that a person changed since.
--
-- SQLSTATEs of the form PTnnn are answered by PostgREST with HTTP status nnn; the
-- Edge Function reads them from error.code.

-- ── Tokens ──────────────────────────────────────────────────────────────────
create table public.agent_access_tokens (
  id            text primary key check (length(id) = 26),
  owner_email   text not null references public.app_users(email) on delete cascade,
  label         text not null check (label = btrim(label) and length(label) between 1 and 60),
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_hint    text not null check (length(token_hint) = 4),
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index idx_agent_access_tokens_owner
  on public.agent_access_tokens (owner_email, created_at desc);

-- ── Runs ────────────────────────────────────────────────────────────────────
create table public.agent_runs (
  id            text primary key check (length(id) = 26),
  token_id      text references public.agent_access_tokens(id) on delete set null,
  started_at    timestamptz not null default now(),
  heartbeat_at  timestamptz not null default now(),
  finished_at   timestamptz,
  trigger       text check (trigger is null or length(trigger) <= 200),
  summary       text check (summary is null or length(summary) <= 4000)
);

create unique index agent_runs_single_unfinished
  on public.agent_runs ((true)) where finished_at is null;
create index idx_agent_runs_started on public.agent_runs (started_at desc);
create index idx_agent_runs_token on public.agent_runs (token_id);

-- ── What was searched where ─────────────────────────────────────────────────
create table public.product_lookup_log (
  id                   bigint generated always as identity primary key,
  product_id           text not null references public.products(id) on delete cascade,
  source               text not null check (source ~ '^[a-z0-9][a-z0-9.-]{1,79}$'),
  query                text check (query is null or length(query) <= 300),
  outcome              text not null check (
    outcome in ('found', 'not_found', 'ambiguous', 'blocked', 'error', 'not_needed', 'undone')
  ),
  url                  text check (url is null or (url ~ '^https://[^[:space:]]+$' and length(url) <= 2000)),
  note                 text check (note is null or length(note) <= 500),
  packaged_product_id  text references public.packaged_products(id) on delete set null,
  run_id               text references public.agent_runs(id) on delete set null,
  created_at           timestamptz not null default now()
);

create index idx_product_lookup_log_product
  on public.product_lookup_log (product_id, created_at desc);
create index idx_product_lookup_log_card
  on public.product_lookup_log (packaged_product_id) where packaged_product_id is not null;
create index idx_product_lookup_log_run
  on public.product_lookup_log (run_id) where run_id is not null;

comment on table public.product_lookup_log is
  'Where a product card was looked for and what came back, so the agent does not search twice. "not_needed": the product has no label worth a card (loose produce, a bag). "undone" is written when a batch of cards is undone: the source was wrong for this product.';

-- ── «Сфотографувати» ────────────────────────────────────────────────────────
create table public.photo_requests (
  id               text primary key check (length(id) = 26),
  product_id       text not null references public.products(id) on delete cascade,
  reason           text not null check (length(btrim(reason)) between 1 and 300),
  requested_shots  text[] not null default '{}' check (
    requested_shots <@ array['front', 'back', 'nutrition', 'ingredients', 'barcode']::text[]
  ),
  status           text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  created_at       timestamptz not null default now(),
  resolved_at      timestamptz,
  constraint photo_requests_resolved_at_matches_status
    check ((status = 'open') = (resolved_at is null))
);

create unique index photo_requests_one_open_per_product
  on public.photo_requests (product_id) where status = 'open';
create index idx_photo_requests_product on public.photo_requests (product_id, created_at desc);

-- ── Journal of card writes, and the daily counters ──────────────────────────
create table public.agent_card_changes (
  id                   bigint generated always as identity primary key,
  packaged_product_id  text not null references public.packaged_products(id) on delete cascade,
  run_id               text references public.agent_runs(id) on delete set null,
  action               text not null check (action in ('created', 'completed', 'linked', 'photo')),
  source               text not null check (source in ('web', 'label')),
  batch                text not null check (batch ~ '^[a-z0-9][a-z0-9._-]{2,59}$'),
  -- [{product_id, not_applicable, reason}]: the products linked by this change and the
  -- «Без упаковки» mark each had before, which linking clears. Only a product without
  -- a card is ever linked, so there is no previous link to remember.
  links                jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array'),
  -- When the links were taken back, so repeating an undo leaves a later link alone.
  links_undone_at      timestamptz,
  storage_path         text,
  -- The card right after this change, or NULL when a person had changed it before.
  snapshot             jsonb,
  raw                  jsonb,
  created_at           timestamptz not null default now()
);

create index idx_agent_card_changes_card
  on public.agent_card_changes (packaged_product_id, id desc);
create index idx_agent_card_changes_batch on public.agent_card_changes (batch);
create index idx_agent_card_changes_run
  on public.agent_card_changes (run_id) where run_id is not null;

-- One row per object the agent uploaded or is about to, so the sum counts uploads that
-- are still on their way. An object leaves the list with its photo row.
create table public.agent_photo_uploads (
  storage_path  text primary key,
  byte_size     bigint not null check (byte_size > 0),
  created_at    timestamptz not null default now()
);

create table public.agent_daily_usage (
  day   date not null,
  kind  text not null,
  used  bigint not null check (used >= 0),
  primary key (day, kind)
);

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table public.agent_access_tokens enable row level security;
alter table public.agent_runs          enable row level security;
alter table public.product_lookup_log  enable row level security;
alter table public.photo_requests      enable row level security;
alter table public.agent_card_changes  enable row level security;
alter table public.agent_photo_uploads enable row level security;
alter table public.agent_daily_usage   enable row level security;

revoke all on
  public.agent_access_tokens, public.agent_runs, public.product_lookup_log,
  public.photo_requests, public.agent_card_changes, public.agent_photo_uploads,
  public.agent_daily_usage
  from public, anon, authenticated;
grant all on
  public.agent_access_tokens, public.agent_runs, public.product_lookup_log,
  public.photo_requests, public.agent_card_changes, public.agent_photo_uploads,
  public.agent_daily_usage
  to service_role;

create policy "owner_read_agent_access_tokens"
  on public.agent_access_tokens for select to authenticated
  using (
    (select public.is_allowed_user())
    and owner_email = (select auth.jwt() ->> 'email')
  );
create policy "allowlist_read_agent_runs"
  on public.agent_runs for select to authenticated
  using ((select public.is_allowed_user()));
create policy "allowlist_read_photo_requests"
  on public.photo_requests for select to authenticated
  using ((select public.is_allowed_user()));

-- token_hash stays readable to service_role only, so clients must name columns.
grant select (id, owner_email, label, token_hint, last_used_at, revoked_at, created_at)
  on public.agent_access_tokens to authenticated;
grant select on public.agent_runs, public.photo_requests to authenticated;

-- ── The owner's side: tokens and dismissing a request ───────────────────────
create function public.create_agent_token(p_id text, p_label text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := auth.jwt() ->> 'email';
  v_token text;
begin
  if v_email is null or not public.is_allowed_user() then
    raise exception 'Not authorized';
  end if;
  if (
    select count(*) from public.agent_access_tokens t
     where t.owner_email = v_email and t.revoked_at is null
  ) >= 3 then
    raise exception 'Too many active agent tokens';
  end if;

  -- 256 random bits. Only the hash is stored; the caller sees the token once.
  v_token := 'fta_' || rtrim(
    translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'),
    '='
  );
  insert into public.agent_access_tokens (id, owner_email, label, token_hash, token_hint)
  values (
    p_id, v_email, btrim(p_label),
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    right(v_token, 4)
  );
  return v_token;
end;
$$;

create function public.revoke_agent_token(p_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  update public.agent_access_tokens
     set revoked_at = now()
   where id = p_id
     and owner_email = (auth.jwt() ->> 'email')
     and revoked_at is null;
  if not found then raise exception 'Agent token not found'; end if;
end;
$$;

create function public.dismiss_photo_request(p_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  update public.photo_requests
     set status = 'dismissed', resolved_at = now()
   where id = p_id and status = 'open';
  if not found then raise exception 'Photo request is not open'; end if;
end;
$$;

-- An open request has no purpose once the product has a card or needs none. The
-- trigger must never fail the write that fired it (a receipt import, a merge).
create function public.close_photo_request_on_product_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    update public.photo_requests
       set status = case when new.packaged_product_id is not null then 'done' else 'dismissed' end,
           resolved_at = now()
     where product_id = new.id and status = 'open';
  exception when others then
    raise warning 'photo request of product % was not closed: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

create trigger trg_products_close_photo_request
  after update of packaged_product_id, packaging_not_applicable on public.products
  for each row
  when (new.packaged_product_id is not null or new.packaging_not_applicable)
  execute function public.close_photo_request_on_product_change();

-- The owner may delete a photo in the browser, and a deleted card takes its photos
-- along: both give the space back. Like above, never in the way of that write.
create function public.release_agent_photo_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    delete from public.agent_photo_uploads where storage_path = old.storage_path;
  exception when others then
    raise warning 'agent photo % was not released: %', old.storage_path, sqlerrm;
  end;
  return null;
end;
$$;

create trigger trg_packaged_product_photos_release_agent_photo
  after delete on public.packaged_product_photos
  for each row
  execute function public.release_agent_photo_on_delete();

-- ── Authentication and runs (service_role) ──────────────────────────────────
-- Every authenticated call counts as a heartbeat of the token's unfinished run,
-- except `start`, which has to see whether that run is still alive.
create function public.authenticate_agent_token(p_token_hash text, p_heartbeat boolean default true)
returns table (id text, owner_email text, run_id text)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_token public.agent_access_tokens;
  v_run_id text;
begin
  update public.agent_access_tokens t
     set last_used_at = now()
   where t.token_hash = p_token_hash
     and t.revoked_at is null
     and exists (select 1 from public.app_users u where u.email = t.owner_email)
  returning t.* into v_token;
  if not found then return; end if;

  if p_heartbeat then
    update public.agent_runs r
       set heartbeat_at = now()
     where r.token_id = v_token.id and r.finished_at is null
    returning r.id into v_run_id;
  end if;
  return query select v_token.id, v_token.owner_email, v_run_id;
end;
$$;

create function public.agent_run_active()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1 from public.agent_runs r
     where r.finished_at is null
       and r.heartbeat_at > now() - interval '30 minutes'
  );
$$;

create function public.agent_daily_limit(p_kind text)
returns bigint
language sql
immutable
security invoker
set search_path = ''
as $$
  select case p_kind
    when 'runs'                then 60
    when 'receipt_submissions' then 100
    when 'receipt_bytes'       then 10 * 1024 * 1024
    when 'receipt_rejections'  then 50
    when 'cards'               then 150
    when 'card_bytes'          then 1024 * 1024
    when 'links'               then 200
    when 'photos'              then 60
    when 'photo_bytes'         then 50 * 1024 * 1024
    when 'inbox_files'         then 200
    when 'lookups'             then 500
    when 'photo_requests'      then 40
    when 'notifications'       then 20
    when 'advice'              then 10
    when 'undo'                then 10
  end::bigint;
$$;

create function public.consume_agent_quota(p_kind text, p_amount bigint default 1)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_limit bigint := public.agent_daily_limit(p_kind);
  v_used  bigint;
begin
  if v_limit is null or coalesce(p_amount, 0) < 1 then
    raise exception 'Unknown quota %', p_kind using errcode = 'PT400';
  end if;
  insert into public.agent_daily_usage as u (day, kind, used)
  values ((now() at time zone 'utc')::date, p_kind, p_amount)
  on conflict (day, kind) do update set used = u.used + excluded.used
  returning u.used into v_used;
  -- Raising undoes the increment together with whatever the caller did.
  if v_used > v_limit then
    raise exception 'Daily limit reached: % (% per day)', p_kind, v_limit using errcode = 'PT429';
  end if;
end;
$$;

create function public.agent_quota_left()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_object_agg(k.kind, greatest(public.agent_daily_limit(k.kind) - coalesce(u.used, 0), 0))
    from unnest(array[
      'receipt_submissions', 'cards', 'links', 'photos', 'photo_bytes', 'lookups', 'photo_requests',
      'notifications'
    ]) as k(kind)
    left join public.agent_daily_usage u
      on u.kind = k.kind and u.day = (now() at time zone 'utc')::date;
$$;

create function public.start_agent_run(p_id text, p_token_id text, p_trigger text default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_active public.agent_runs;
begin
  perform pg_advisory_xact_lock(hashtextextended('agent_runs', 0));
  select * into v_active from public.agent_runs where finished_at is null;
  if found then
    -- The caller names the run, so repeating a start whose reply was lost is not "busy".
    if v_active.id = p_id and v_active.token_id = p_token_id then
      return jsonb_build_object('busy', false, 'run_id', p_id);
    end if;
    if v_active.heartbeat_at > now() - interval '30 minutes' then
      return jsonb_build_object(
        'busy', true, 'run_id', v_active.id,
        'started_at', v_active.started_at, 'heartbeat_at', v_active.heartbeat_at
      );
    end if;
    update public.agent_runs
       set finished_at = now(),
           summary = coalesce(summary, 'Сеанс обірвався: понад 30 хвилин без активності.')
     where id = v_active.id;
  end if;
  perform public.consume_agent_quota('runs');
  insert into public.agent_runs (id, token_id, trigger)
  values (p_id, p_token_id, nullif(left(btrim(coalesce(p_trigger, '')), 200), ''));
  return jsonb_build_object('busy', false, 'run_id', p_id);
end;
$$;

create function public.finish_agent_run(p_run_id text, p_summary text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.agent_runs
     set finished_at = coalesce(finished_at, now()),
         heartbeat_at = now(),
         summary = left(btrim(p_summary), 4000)
   where id = p_run_id;
  if not found then raise exception 'Run not found' using errcode = 'PT404'; end if;
end;
$$;

-- What is still to be done for a product without a card:
--   'lookup'       nobody has searched for it yet;
--   'photo'        the search brought no card, and the owner has not been asked;
--   'photo_later'  the same, but its store already has five open requests;
--   null           settled: asked, refused by the owner, or not worth a card.
create function public.agent_products_todo()
returns table (product_id text, todo text)
language sql
stable
security invoker
set search_path = ''
as $$
  with full_stores as materialized (
    select public.canonical_store_name(p.store) as store
      from public.photo_requests r
      join public.products p on p.id = r.product_id
     where r.status = 'open'
     group by 1
    having count(*) >= 5
  )
  select q.id,
         case
           when not exists (select 1 from public.product_lookup_log l where l.product_id = q.id)
             then 'lookup'
           when exists (select 1 from public.product_lookup_log l
                         where l.product_id = q.id and l.outcome = 'not_needed')
             then null
           -- A request that was closed as done, but brought no card, may be repeated.
           when (select r.status from public.photo_requests r
                  where r.product_id = q.id
                  order by r.created_at desc, r.id desc limit 1) in ('open', 'dismissed')
             then null
           when public.canonical_store_name(q.store) in (select f.store from full_stores f)
             then 'photo_later'
           else 'photo'
         end
    from public.v_packaging_queue_products q;
$$;

-- The documents the agent may open and answer: those waiting for it, and those it or
-- the automatic intake left with an error that a better reading can correct. Browser
-- uploads and the owner's decisions (a possible duplicate, not a receipt) are not
-- among them. submit_agent_receipt_json accepts exactly the same files.
create function public.agent_import_file_open(p_file public.receipt_import_files)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select p_file.status = 'awaiting_agent'
      or (p_file.status = 'needs_review'
          and coalesce(p_file.exception_kind in ('validation', 'save_failed', 'parse_failed'), false)
          and num_nonnulls(p_file.email_message_id, p_file.drive_file_id, p_file.agent_submitted_at) > 0);
$$;

-- Only how many wait for the owner and why: enough to mention them, nothing to open.
create function public.agent_imports_for_owner()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(x.kind, x.files), '{}'::jsonb)
    from (
      select coalesce(f.exception_kind, 'other') as kind, count(*) as files
        from public.receipt_import_files f
       where f.status = 'needs_review' and not public.agent_import_file_open(f)
       group by 1
    ) x;
$$;

create function public.agent_work_summary()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with todo as materialized (
    select t.product_id, t.todo from public.agent_products_todo() t
     where t.todo in ('lookup', 'photo')
  ),
  -- Every receipt of the last days, however it got here: the run may have been woken
  -- by one that the owner saved. The window is that of trg_receipt_wake_agent.
  recent as (
    select r.id, r.store, r.date, r.created_at,
           count(distinct t.product_id) filter (where t.todo = 'lookup') as to_look_up,
           count(distinct t.product_id) filter (where t.todo = 'photo') as to_photograph
      from public.receipts r
      join public.items i on i.receipt_id = r.id
      join todo t on t.product_id = i.product_id
     where r.date between current_date - 7 and current_date + 1
     group by r.id
     order by r.date desc, r.created_at desc, r.id
     limit 20
  )
  select jsonb_build_object(
    'receipts_waiting',
      (select count(*) from public.receipt_import_files f where f.status = 'awaiting_agent'),
    'receipts_to_correct',
      (select count(*) from public.receipt_import_files f
        where f.status = 'needs_review' and public.agent_import_file_open(f)),
    'imports_for_owner', public.agent_imports_for_owner(),
    'recent_receipts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'receipt_id', r.id, 'store', r.store, 'date', r.date,
               'to_look_up', r.to_look_up, 'to_photograph', r.to_photograph
             ) order by r.date desc, r.created_at desc, r.id)
        from recent r), '[]'::jsonb),
    'inbox_new',
      (select count(*) from public.packaging_inbox_files i where i.status = 'new'),
    'products_without_card_30_days', q.total,
    'products_to_look_up_30_days', q.to_look_up,
    'products_to_photograph_30_days', q.to_photograph,
    'photo_requests_open',
      (select count(*) from public.photo_requests r where r.status = 'open'),
    'left_today', public.agent_quota_left()
  )
  from (
    select count(*) as total,
           count(*) filter (where t.todo = 'lookup') as to_look_up,
           count(*) filter (where t.todo = 'photo') as to_photograph
      from public.search_packaging_candidates(
        p_limit => 100000, p_last_purchased_since => (current_date - 30)
      ) c
      left join todo t on t.product_id = c.product_id
  ) q;
$$;

-- ── Receipts ────────────────────────────────────────────────────────────────
-- Files by id, or with NULL the ones that need a second look. A browser upload that the
-- agent never worked on does not exist here, whatever its state.
create function public.agent_import_files(p_file_ids text[] default null, p_limit integer default 50)
returns table (
  file_id              text,
  status               text,
  original_filename    text,
  mime_type            text,
  size_bytes           bigint,
  storage_path         text,
  document_kind        text,
  exception_kind       text,
  error_message        text,
  receipt_id           text,
  duplicate_receipt_id text,
  agent_submitted_at   timestamptz,
  created_at           timestamptz,
  open_to_agent        boolean,
  manual_json          jsonb,
  -- What an earlier reading found; the worker refuses a JSON that contradicts it.
  reference            jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select f.id, f.status, f.original_filename, f.mime_type, f.original_size_bytes, f.storage_path,
         f.document_kind, f.exception_kind, f.error_message, f.receipt_id, f.duplicate_receipt_id,
         f.agent_submitted_at, f.created_at, public.agent_import_file_open(f),
         case when p_file_ids is not null then f.manual_json end,
         case when p_file_ids is not null and f.parsed_json is not null then jsonb_build_object(
           'total_orig', f.parsed_json -> 'total_orig',
           'article_count', f.parsed_json -> 'article_count') end
    from public.receipt_import_files f
   where case
           when p_file_ids is null then f.status = 'needs_review' and public.agent_import_file_open(f)
           else f.id = any (p_file_ids) and (
             f.status = 'awaiting_agent'
             or num_nonnulls(f.email_message_id, f.drive_file_id, f.agent_submitted_at) > 0)
         end
   order by f.created_at desc, f.id
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

create function public.agent_submit_receipt(p_file_id text, p_manual_json jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform public.consume_agent_quota('receipt_submissions');
  perform public.consume_agent_quota('receipt_bytes', octet_length(p_manual_json::text));
  perform public.submit_agent_receipt_json(p_file_id, p_manual_json);
end;
$$;

create function public.agent_reject_receipt(p_file_id text, p_document_kind text, p_message text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform public.consume_agent_quota('receipt_rejections');
  perform public.reject_agent_receipt_file(p_file_id, p_document_kind, p_message);
end;
$$;

-- ── Products without a card ─────────────────────────────────────────────────
-- p_todo: 'lookup' or 'photo' leaves only the products waiting for that step.
create function public.agent_products_without_card(
  p_query      text    default '',
  p_store      text    default null,
  p_receipt_id text    default null,
  p_since      date    default null,
  p_todo       text    default null,
  p_limit      integer default 30,
  p_offset     integer default 0
)
returns table (
  product_id         text,
  product_name       text,
  store              text,
  store_product_code text,
  category           text,
  brand              text,
  is_organic         boolean,
  product_family_id  text,
  product_variant_id text,
  receipt_labels     text[],
  purchases_count    integer,
  last_purchased_on  date,
  last_price_orig    numeric,
  last_currency      text,
  lookups            jsonb,
  photo_request      jsonb,
  todo               text,
  total_count        bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.product_id, c.product_name, c.store, c.store_product_code, c.category, c.brand,
         c.is_organic, c.product_family_id, c.product_variant_id, c.receipt_labels,
         c.purchases_count, c.last_purchased_on, c.last_price_orig, c.last_currency,
         l.lookups, r.photo_request, t.todo, count(*) over ()
    from public.search_packaging_candidates(
           p_query => p_query, p_limit => 100000, p_last_purchased_since => p_since
         ) c
    left join public.agent_products_todo() t on t.product_id = c.product_id
    left join lateral (
      select jsonb_agg(jsonb_build_object(
               'source', x.source, 'outcome', x.outcome, 'on', x.created_at::date, 'url', x.url
             ) order by x.id desc) as lookups
        from (
          select * from public.product_lookup_log g
           where g.product_id = c.product_id
           order by g.id desc
           limit 8
        ) x
    ) l on true
    left join lateral (
      -- The newest one, whatever its state: a dismissed request must stay visible,
      -- or the same photo would be asked for again.
      select jsonb_build_object(
               'id', q.id, 'status', q.status, 'on', q.created_at::date, 'shots', q.requested_shots
             ) as photo_request
        from public.photo_requests q
       where q.product_id = c.product_id
       order by q.created_at desc, q.id desc
       limit 1
    ) r on true
   where (p_store is null
          or public.canonical_store_name(c.store) = public.canonical_store_name(p_store))
     and (p_receipt_id is null or exists (
           select 1 from public.items i
            where i.receipt_id = p_receipt_id and i.product_id = c.product_id))
     and (p_todo is null or t.todo = p_todo)
   order by c.last_purchased_on desc nulls last, c.purchases_count desc, c.product_name, c.product_id
   limit  least(greatest(coalesce(p_limit, 30), 1), 200)
  offset  greatest(coalesce(p_offset, 0), 0);
$$;

create function public.log_product_lookups(p_run_id text, p_entries jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_entries) is distinct from 'array'
     or jsonb_array_length(p_entries) not between 1 and 100 then
    raise exception 'Between 1 and 100 lookups are required' using errcode = 'PT400';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_entries) as e(product_id text)
     where not exists (select 1 from public.products p where p.id = e.product_id)
  ) then
    raise exception 'Unknown product_id in lookups' using errcode = 'PT404';
  end if;

  -- The same answer from the same source on the same day is a retry.
  insert into public.product_lookup_log
    (product_id, source, query, outcome, url, note, packaged_product_id, run_id)
  select distinct on (e.product_id, e.source, e.outcome)
         e.product_id, e.source, e.query, e.outcome, e.url, e.note, e.card_id, p_run_id
    from jsonb_to_recordset(p_entries) as e(
           product_id text, source text, query text, outcome text, url text, note text, card_id text)
   where not exists (
     select 1 from public.product_lookup_log l
      where l.product_id = e.product_id and l.source = e.source and l.outcome = e.outcome
        and l.created_at > now() - interval '1 day'
   );
  get diagnostics v_count = row_count;
  if v_count > 0 then perform public.consume_agent_quota('lookups', v_count); end if;
  return v_count;
end;
$$;

-- ── Cards ───────────────────────────────────────────────────────────────────
create function public.agent_card_snapshot(p_card public.packaged_products)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select to_jsonb(p_card) - array['created_at', 'updated_at', 'raw_import_json'];
$$;

create function public.search_agent_cards(
  p_query     text    default '',
  p_barcode   text    default null,
  p_family_id text    default null,
  p_batch     text    default null,
  p_limit     integer default 20
)
returns table (
  card_id           text,
  name              text,
  brand             text,
  barcode           text,
  category          text,
  product_family_id text,
  product_variant_id text,
  package_size      numeric,
  package_unit      text,
  has_nutrition     boolean,
  has_ingredients   boolean,
  product_url       text,
  batches           text[],
  photos_count      bigint,
  products          jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.id, p.name, p.brand, p.barcode, p.category, p.product_family_id, p.product_variant_id,
         p.package_size, p.package_unit::text,
         p.nutrition_basis is not null, p.ingredients_text is not null, p.product_url,
         -- Cards made before the journal existed carry their batch in the raw JSON.
         array(
           select distinct b from (
             select c.batch as b from public.agent_card_changes c where c.packaged_product_id = p.id
             union all
             select p.raw_import_json ->> 'batch'
           ) x where b is not null order by b
         ),
         (select count(*) from public.packaged_product_photos ph where ph.packaged_product_id = p.id),
         (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'store', s.store)
                                    order by s.store, s.name), '[]'::jsonb)
            from public.products s where s.packaged_product_id = p.id)
    from public.packaged_products p
   where (p_barcode is null or p.barcode = p_barcode)
     and (p_family_id is null or p.product_family_id = p_family_id)
     and (p_batch is null or p.raw_import_json ->> 'batch' = p_batch or exists (
           select 1 from public.agent_card_changes c
            where c.packaged_product_id = p.id and c.batch = p_batch))
     and not exists (
       select 1
         from unnest(string_to_array(public.normalize_product_search(coalesce(p_query, '')), ' ')) as t(token)
        where t.token <> ''
          and strpos(public.normalize_product_search(concat_ws(' ', p.name, p.brand, p.barcode)), t.token) = 0
     )
   order by p.name, p.id
   limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

-- The card a submitted one stands for: the given id, else the same barcode, else
-- (only when neither side has a barcode) the same name. `possible` lists cards of
-- the same name where exactly one side has a barcode: likely the same product, but
-- that is a decision and not a match.
create function public.match_agent_card(p_card_id text, p_barcode text, p_name text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with matched as (
    select p.*
      from public.packaged_products p
     where case
       when p_card_id is not null then p.id = p_card_id
       when p_barcode is not null then p.barcode = p_barcode
       else p.barcode is null and lower(btrim(p.name)) = lower(btrim(p_name))
     end
     limit 1
  )
  select jsonb_build_object(
    'card', (select to_jsonb(m) - 'raw_import_json' from matched m),
    'possible', coalesce((
      select jsonb_agg(jsonb_build_object('card_id', p.id, 'name', p.name, 'barcode', p.barcode))
        from public.packaged_products p
       where not exists (select 1 from matched)
         and lower(btrim(p.name)) = lower(btrim(p_name))
         and (p.barcode is null) <> (p_barcode is null)
    ), '[]'::jsonb)
  );
$$;

-- Creates a card, or fills only the empty fields of p_card_id, and links store
-- products that have no card yet. p_card is a complete packaged_products row built
-- by packages/domain. A dry run does everything, reads the result and rolls back,
-- so it reports exactly what the real call would do.
create function public.save_agent_card(
  p_card_id          text,
  p_card             jsonb,
  p_link_product_ids text[],
  p_source           text,
  p_batch            text,
  p_run_id           text,
  p_dry_run          boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_new        public.packaged_products;
  v_before     public.packaged_products;
  v_card       public.packaged_products;
  v_product    public.products;
  v_product_id text;
  v_previous   jsonb;
  v_untouched  boolean := true;
  v_nutrition  boolean;
  v_action     text;
  v_filled     text[] := '{}';
  v_linked     text[] := '{}';
  v_links      jsonb  := '[]'::jsonb;
  v_already    text[] := '{}';
  v_conflicts  jsonb  := '[]'::jsonb;
  v_result     jsonb;
begin
  if p_source is null or p_source not in ('web', 'label') then
    raise exception 'source must be web or label' using errcode = 'PT400';
  end if;
  if octet_length(p_card::text) > 32 * 1024 then
    raise exception 'The card is larger than 32 KB: shorten its texts' using errcode = 'PT400';
  end if;
  if p_batch is null or p_batch !~ '^[a-z0-9][a-z0-9._-]{2,59}$' then
    raise exception 'batch must be 3..60 characters of a-z, 0-9, dot, dash or underscore'
      using errcode = 'PT400';
  end if;
  if p_source = 'web' and (p_card ->> 'product_url') is null then
    raise exception 'A card from the web must carry product_url' using errcode = 'PT400';
  end if;
  if cardinality(coalesce(p_link_product_ids, '{}')) > 20 then
    raise exception 'At most 20 products can be linked at once' using errcode = 'PT400';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('agent_cards', 0));
  begin
    v_new := jsonb_populate_record(null::public.packaged_products, p_card);
    if p_card_id is null then
      insert into public.packaged_products select (v_new).* returning * into v_card;
      v_action := 'created';
    else
      select * into v_before from public.packaged_products where id = p_card_id for update;
      if not found then raise exception 'Card not found' using errcode = 'PT404'; end if;
      if v_before.barcode <> v_new.barcode then
        raise exception 'The card has barcode %, not %: this is another product',
          v_before.barcode, v_new.barcode using errcode = 'PT409';
      end if;

      -- Nutrients are only comparable within one printed column.
      v_nutrition := v_before.nutrition_basis is null
                     or v_before.nutrition_basis is not distinct from v_new.nutrition_basis;
      v_card := v_before;
      v_card.brand            := coalesce(v_card.brand, v_new.brand);
      v_card.barcode          := coalesce(v_card.barcode, v_new.barcode);
      if v_card.product_variant_id is null
         and (v_card.product_family_id is null
              or v_card.product_family_id = v_new.product_family_id) then
        v_card.product_variant_id := v_new.product_variant_id;
      end if;
      v_card.product_family_id := coalesce(v_card.product_family_id, v_new.product_family_id);
      v_card.is_organic       := coalesce(v_card.is_organic, v_new.is_organic);
      if v_card.package_size is null then
        v_card.package_size := v_new.package_size;
        v_card.package_unit := v_new.package_unit;
      end if;
      v_card.package_count    := coalesce(v_card.package_count, v_new.package_count);
      v_card.serving_size     := coalesce(v_card.serving_size, v_new.serving_size);
      if v_nutrition then
        v_card.nutrition_basis := coalesce(v_card.nutrition_basis, v_new.nutrition_basis);
        v_card.energy_kj       := coalesce(v_card.energy_kj, v_new.energy_kj);
        v_card.energy_kcal     := coalesce(v_card.energy_kcal, v_new.energy_kcal);
        v_card.fat_g           := coalesce(v_card.fat_g, v_new.fat_g);
        v_card.saturated_fat_g := coalesce(v_card.saturated_fat_g, v_new.saturated_fat_g);
        v_card.carbohydrate_g  := coalesce(v_card.carbohydrate_g, v_new.carbohydrate_g);
        v_card.sugars_g        := coalesce(v_card.sugars_g, v_new.sugars_g);
        v_card.fibre_g         := coalesce(v_card.fibre_g, v_new.fibre_g);
        v_card.protein_g       := coalesce(v_card.protein_g, v_new.protein_g);
        v_card.salt_g          := coalesce(v_card.salt_g, v_new.salt_g);
      end if;
      v_card.nutri_score      := coalesce(v_card.nutri_score, v_new.nutri_score);
      if cardinality(v_card.allergens) = 0 then v_card.allergens := v_new.allergens; end if;
      if cardinality(v_card.allergen_traces) = 0 then
        v_card.allergen_traces := v_new.allergen_traces;
      end if;
      v_card.ingredients_text := coalesce(v_card.ingredients_text, v_new.ingredients_text);
      v_card.notes            := coalesce(v_card.notes, v_new.notes);
      v_card.product_url      := coalesce(v_card.product_url, v_new.product_url);
      v_card.review_notes     := v_card.review_notes || array(
        select n.note from unnest(v_new.review_notes) with ordinality as n(note, position)
         where n.note <> all (v_before.review_notes)
         order by n.position
      );
      -- Existing pairs win: they are the owner's edit or an earlier import.
      v_card.attributes       := v_new.attributes || v_card.attributes;

      select coalesce(array_agg(k.key order by k.key), '{}') into v_filled
        from jsonb_each(public.agent_card_snapshot(v_card)) k
       where k.value is distinct from (public.agent_card_snapshot(v_before) -> k.key);
      v_action := case when cardinality(v_filled) > 0 then 'completed' else 'unchanged' end;

      select c.snapshot into v_previous
        from public.agent_card_changes c
       where c.packaged_product_id = p_card_id
       order by c.id desc
       limit 1;
      v_untouched := v_previous is not null and v_previous = public.agent_card_snapshot(v_before);

      if v_action = 'completed' then
        update public.packaged_products p set
          brand = v_card.brand, barcode = v_card.barcode,
          product_family_id = v_card.product_family_id,
          product_variant_id = v_card.product_variant_id,
          is_organic = v_card.is_organic,
          package_size = v_card.package_size, package_unit = v_card.package_unit,
          package_count = v_card.package_count, serving_size = v_card.serving_size,
          nutrition_basis = v_card.nutrition_basis,
          energy_kj = v_card.energy_kj, energy_kcal = v_card.energy_kcal,
          fat_g = v_card.fat_g, saturated_fat_g = v_card.saturated_fat_g,
          carbohydrate_g = v_card.carbohydrate_g, sugars_g = v_card.sugars_g,
          fibre_g = v_card.fibre_g, protein_g = v_card.protein_g, salt_g = v_card.salt_g,
          nutri_score = v_card.nutri_score,
          allergens = v_card.allergens, allergen_traces = v_card.allergen_traces,
          ingredients_text = v_card.ingredients_text, notes = v_card.notes,
          product_url = v_card.product_url,
          review_notes = v_card.review_notes, attributes = v_card.attributes
         where p.id = p_card_id
        returning * into v_card;
      end if;
    end if;

    foreach v_product_id in array coalesce(p_link_product_ids, '{}') loop
      select * into v_product from public.products where id = v_product_id for update;
      if not found then
        raise exception 'Product % not found', v_product_id using errcode = 'PT404';
      end if;
      if v_product.packaged_product_id = v_card.id then
        v_already := v_already || v_product_id;
      elsif v_product.packaged_product_id is not null then
        v_conflicts := v_conflicts || jsonb_build_object(
          'product_id', v_product_id, 'card_id', v_product.packaged_product_id);
      elsif not exists (select 1 from public.v_packaging_link_targets t where t.id = v_product_id) then
        raise exception 'Product % is a deposit or a refund, it cannot have a card', v_product_id
          using errcode = 'PT409';
      else
        update public.products set packaged_product_id = v_card.id where id = v_product_id;
        v_linked := v_linked || v_product_id;
        v_links := v_links || jsonb_build_object(
          'product_id', v_product_id,
          'not_applicable', v_product.packaging_not_applicable,
          'reason', v_product.packaging_not_applicable_reason);
      end if;
    end loop;

    if v_action = 'unchanged' and cardinality(v_linked) > 0 then v_action := 'linked'; end if;
    if v_action in ('created', 'completed') then perform public.consume_agent_quota('cards'); end if;
    if cardinality(v_linked) > 0 then
      perform public.consume_agent_quota('links', cardinality(v_linked));
    end if;
    if v_action <> 'unchanged' then
      perform public.consume_agent_quota('card_bytes', octet_length(p_card::text));
      insert into public.agent_card_changes
        (packaged_product_id, run_id, action, source, batch, links, snapshot, raw)
      values (
        v_card.id, p_run_id, v_action, p_source, p_batch, v_links,
        case when v_untouched then public.agent_card_snapshot(v_card) end,
        p_card -> 'raw_import_json'
      );
    end if;

    v_result := jsonb_build_object(
      'card_id', case when p_dry_run and p_card_id is null then null else v_card.id end,
      'action', v_action, 'dry_run', coalesce(p_dry_run, false),
      'filled', v_filled, 'linked', v_linked, 'already_linked', v_already,
      'link_conflicts', v_conflicts
    );
    if p_dry_run then raise exception using errcode = 'PTDRY', message = 'dry run'; end if;
  exception when sqlstate 'PTDRY' then
    null;
  end;
  return v_result;
end;
$$;

-- A photo costs Storage, so an upload is paid for before the bytes are written. A file
-- attached from the inbox is referenced and needs no reservation, except for a second
-- card: storage_path is unique, so that card gets a copy of the object.
create function public.reserve_agent_photo_upload(p_storage_path text, p_bytes bigint)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if coalesce(position('/agent-' in p_storage_path), 0) = 0 or coalesce(p_bytes, 0) < 1 then
    raise exception 'An agent photo needs its own path and a size' using errcode = 'PT400';
  end if;
  -- Two uploads at once would each see the total without the other.
  perform pg_advisory_xact_lock(hashtextextended('agent_photo_uploads', 0));
  -- The path is named by the content: this is a retry, and it is paid for.
  if exists (select 1 from public.agent_photo_uploads u where u.storage_path = p_storage_path) then
    return;
  end if;
  if (select coalesce(sum(u.byte_size), 0) from public.agent_photo_uploads u) + p_bytes
     > 300 * 1024 * 1024 then
    raise exception 'Photos uploaded by the agent already take 300 MB' using errcode = 'PT429';
  end if;
  perform public.consume_agent_quota('photo_bytes', p_bytes);
  insert into public.agent_photo_uploads (storage_path, byte_size) values (p_storage_path, p_bytes);
end;
$$;

-- For an object that was removed again without ever getting a photo row.
create function public.release_agent_photo_upload(p_storage_path text)
returns void
language sql
security invoker
set search_path = ''
as $$
  delete from public.agent_photo_uploads u
   where u.storage_path = p_storage_path
     and not exists (select 1 from public.packaged_product_photos ph where ph.storage_path = p_storage_path);
$$;

create function public.attach_agent_card_photo(
  p_photo         jsonb,
  p_batch         text,
  p_run_id        text,
  p_inbox_file_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_photo    public.packaged_product_photos;
  v_existing public.packaged_product_photos;
  v_card     public.packaged_products;
  v_previous jsonb;
begin
  v_photo := jsonb_populate_record(null::public.packaged_product_photos, p_photo);
  perform pg_advisory_xact_lock(hashtextextended('agent_cards', 0));
  select * into v_card from public.packaged_products where id = v_photo.packaged_product_id;
  if not found then raise exception 'Card not found' using errcode = 'PT404'; end if;

  select * into v_existing from public.packaged_product_photos where storage_path = v_photo.storage_path;
  if found then
    if v_existing.packaged_product_id <> v_card.id then
      raise exception 'This file is already attached to card %', v_existing.packaged_product_id
        using errcode = 'PT409';
    end if;
    return jsonb_build_object('photo_id', v_existing.id, 'already', true);
  end if;
  if (select count(*) from public.packaged_product_photos where packaged_product_id = v_card.id) >= 20 then
    raise exception 'The card already has 20 photos' using errcode = 'PT409';
  end if;

  perform public.consume_agent_quota('photos');
  v_photo.sort_order := (
    select coalesce(max(sort_order) + 1, 0)
      from public.packaged_product_photos where packaged_product_id = v_card.id
  );
  insert into public.packaged_product_photos select (v_photo).*;

  select c.snapshot into v_previous
    from public.agent_card_changes c
   where c.packaged_product_id = v_card.id
   order by c.id desc
   limit 1;
  insert into public.agent_card_changes
    (packaged_product_id, run_id, action, source, batch, storage_path, snapshot)
  values (
    v_card.id, p_run_id, 'photo', 'label', p_batch, v_photo.storage_path,
    case when v_previous = public.agent_card_snapshot(v_card) then v_previous end
  );
  if p_inbox_file_id is not null then
    update public.packaging_inbox_files
       set packaged_product_id = v_card.id
     where id = p_inbox_file_id and packaged_product_id is null;
  end if;
  return jsonb_build_object('photo_id', v_photo.id, 'already', false);
end;
$$;

create function public.resolve_packaging_inbox_file(
  p_file_id text,
  p_status  text,
  p_note    text default null,
  p_card_id text default null
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_file public.packaging_inbox_files;
begin
  if p_status is null or p_status not in ('processed', 'ignored') then
    raise exception 'status must be processed or ignored' using errcode = 'PT400';
  end if;
  if p_card_id is not null
     and not exists (select 1 from public.packaged_products where id = p_card_id) then
    raise exception 'Card not found' using errcode = 'PT404';
  end if;
  select * into v_file from public.packaging_inbox_files where id = p_file_id for update;
  if not found then raise exception 'Inbox file not found' using errcode = 'PT404'; end if;
  if v_file.status = p_status then return 'already'; end if;
  perform public.consume_agent_quota('inbox_files');
  update public.packaging_inbox_files
     set status = p_status,
         note = coalesce(left(nullif(btrim(p_note), ''), 500), note),
         packaged_product_id = coalesce(p_card_id, packaged_product_id),
         processed_at = now()
   where id = p_file_id;
  return p_status;
end;
$$;

-- Takes back what one batch did: removes the cards it created, while they are exactly as
-- the agent left them, and unlinks the store products it linked, giving each its
-- «Без упаковки» mark back. A card a person has worked on keeps everything, its links
-- too. Fields filled on a card of someone else stay: they cannot be told from an edit.
-- The "undone" log entry keeps the same source from being trusted again.
create function public.undo_agent_card_batch(p_batch text, p_dry_run boolean default true)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_dry_run     boolean := coalesce(p_dry_run, true);
  v_card        public.packaged_products;
  v_snapshot    jsonb;
  v_link        record;
  v_reason      text;
  v_removed     jsonb := '[]'::jsonb;
  v_kept        jsonb := '[]'::jsonb;
  v_unlinked    jsonb := '[]'::jsonb;
  v_removed_ids text[] := '{}';
  v_owned_ids   text[] := '{}';
  v_paths       text[] := '{}';
  v_completed   integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('agent_cards', 0));
  select count(distinct c.packaged_product_id) into v_completed
    from public.agent_card_changes c
   where c.batch = p_batch and c.action = 'completed'
     and not exists (
       select 1 from public.agent_card_changes o
        where o.packaged_product_id = c.packaged_product_id
          and o.batch = p_batch and o.action = 'created');

  for v_card in
    select p.* from public.packaged_products p
     where exists (
       select 1 from public.agent_card_changes c
        where c.packaged_product_id = p.id and c.batch = p_batch and c.action = 'created')
     order by p.name, p.id
       for update
  loop
    select c.snapshot into v_snapshot from public.agent_card_changes c
     where c.packaged_product_id = v_card.id
     order by c.id desc limit 1;

    v_reason := case
      -- Compared key by key, so a column added later does not read as an edit.
      when v_snapshot is null or exists (
             select 1 from jsonb_each(v_snapshot) s
              where (to_jsonb(v_card) -> s.key) is distinct from s.value)
        then 'edited_since'
      when exists (select 1 from public.products p
                    where p.packaged_product_id = v_card.id
                      and not exists (
                        select 1 from public.agent_card_changes c
                         where c.packaged_product_id = v_card.id and c.links_undone_at is null
                           and c.links @> jsonb_build_array(jsonb_build_object('product_id', p.id))))
        then 'linked_by_hand'
      when exists (select 1 from public.packaged_product_photos ph
                    where ph.packaged_product_id = v_card.id
                      and not exists (select 1 from public.agent_card_changes c
                                       where c.packaged_product_id = v_card.id
                                         and c.storage_path = ph.storage_path))
        then 'photo_added_by_hand'
      when exists (select 1 from public.agent_card_changes c
                    where c.packaged_product_id = v_card.id and c.batch <> p_batch)
        then 'changed_by_another_batch'
    end;
    if v_reason is null then
      v_removed_ids := v_removed_ids || v_card.id;
      v_removed := v_removed || jsonb_build_object('card_id', v_card.id, 'name', v_card.name);
    else
      v_kept := v_kept || jsonb_build_object('card_id', v_card.id, 'name', v_card.name, 'reason', v_reason);
      if v_reason <> 'changed_by_another_batch' then v_owned_ids := v_owned_ids || v_card.id; end if;
    end if;
  end loop;

  for v_link in
    select distinct on (l.product_id)
           l.product_id, p.name as product_name, k.id as card_id, k.name as card_name,
           coalesce(l.not_applicable, false) as not_applicable, l.reason,
           coalesce(c.raw #>> '{source,url}', k.product_url) as url, c.source
      from public.agent_card_changes c
     cross join lateral jsonb_to_recordset(c.links)
             as l(product_id text, not_applicable boolean, reason text)
      join public.packaged_products k on k.id = c.packaged_product_id
      join public.products p on p.id = l.product_id and p.packaged_product_id = k.id
     where c.batch = p_batch
       and c.links_undone_at is null
       and k.id <> all (v_owned_ids)
     order by l.product_id, c.id desc
  loop
    if v_link.card_id <> all (v_removed_ids) then
      v_unlinked := v_unlinked || jsonb_build_object(
        'product_id', v_link.product_id, 'product_name', v_link.product_name,
        'card_id', v_link.card_id, 'card_name', v_link.card_name);
    end if;
    if not v_dry_run then
      insert into public.product_lookup_log (product_id, source, outcome, url, note)
      values (
        v_link.product_id,
        coalesce(substring(lower(v_link.url) from '^https://(?:www\.)?([a-z0-9][a-z0-9.-]{1,79})'), v_link.source),
        'undone', v_link.url, 'Скасовано картку з пакета ' || p_batch);
      update public.products
         set packaged_product_id = null,
             packaging_not_applicable = v_link.not_applicable,
             packaging_not_applicable_reason = v_link.reason
       where id = v_link.product_id and packaged_product_id = v_link.card_id;
    end if;
  end loop;

  if not v_dry_run then
    v_paths := array(
      select ph.storage_path from public.packaged_product_photos ph
       where ph.packaged_product_id = any (v_removed_ids) and position('/agent-' in ph.storage_path) > 0
       order by ph.storage_path);
    delete from public.packaged_products where id = any (v_removed_ids);
    update public.agent_card_changes
       set links_undone_at = now()
     where batch = p_batch and links_undone_at is null and links <> '[]'::jsonb
       and packaged_product_id <> all (v_owned_ids);
    if jsonb_array_length(v_removed) + jsonb_array_length(v_unlinked) > 0 then
      perform public.consume_agent_quota('undo');
    end if;
  end if;
  return jsonb_build_object(
    'batch', p_batch, 'dry_run', v_dry_run,
    'removed', v_removed, 'kept', v_kept, 'unlinked', v_unlinked,
    'completed_cards_left_as_they_are', v_completed,
    'storage_paths', v_paths
  );
end;
$$;

-- ── Photo requests ──────────────────────────────────────────────────────────
-- Each item gets its own answer, so one unsuitable product does not lose the rest.
create function public.request_product_photos(p_items jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item     record;
  v_product  public.products;
  v_last     public.photo_requests;
  v_status   text;
  v_id       text;
  v_results  jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 40 then
    raise exception 'Between 1 and 40 photo requests are required' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('agent_photo_requests', 0));
  for v_item in
    select * from jsonb_to_recordset(p_items)
      as i(id text, product_id text, reason text, shots text[])
  loop
    v_id := null;
    select * into v_product from public.products where id = v_item.product_id;
    if not found then
      v_status := 'unknown_product';
    else
      select * into v_last from public.photo_requests r
       where r.product_id = v_product.id
       order by r.created_at desc, r.id desc limit 1;
      if v_last.status = 'open' then
        v_status := 'already_open';
        v_id := v_last.id;
      elsif v_last.status = 'dismissed' then
        -- The owner said no once; asking again is nagging.
        v_status := 'dismissed_before';
      elsif not exists (select 1 from public.v_packaging_queue_products q where q.id = v_product.id) then
        v_status := 'not_needed';
      elsif (
        select count(*) from public.photo_requests r
          join public.products p on p.id = r.product_id
         where r.status = 'open'
           and public.canonical_store_name(p.store) = public.canonical_store_name(v_product.store)
      ) >= 5 then
        v_status := 'store_limit_reached';
      else
        perform public.consume_agent_quota('photo_requests');
        insert into public.photo_requests (id, product_id, reason, requested_shots)
        values (v_item.id, v_product.id, btrim(v_item.reason), coalesce(v_item.shots, '{}'));
        v_status := 'requested';
        v_id := v_item.id;
      end if;
    end if;
    v_results := v_results || jsonb_build_object(
      'product_id', v_item.product_id, 'product_name', v_product.name, 'store', v_product.store,
      'status', v_status, 'request_id', v_id);
  end loop;
  return v_results;
end;
$$;

create function public.list_photo_requests()
returns table (
  request_id text, product_id text, product_name text, store text, reason text,
  requested_shots text[], created_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select r.id, p.id, p.name, p.store, r.reason, r.requested_shots, r.created_at
    from public.photo_requests r
    join public.products p on p.id = r.product_id
   where r.status = 'open'
   order by p.store, r.created_at, r.id
   limit 200;
$$;

create function public.resolve_photo_request(p_id text, p_status text)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_status is null or p_status not in ('done', 'dismissed') then
    raise exception 'status must be done or dismissed' using errcode = 'PT400';
  end if;
  select status into v_status from public.photo_requests where id = p_id for update;
  if not found then raise exception 'Photo request not found' using errcode = 'PT404'; end if;
  if v_status <> 'open' then return v_status; end if;
  update public.photo_requests set status = p_status, resolved_at = now() where id = p_id;
  return p_status;
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function
  public.create_agent_token(text, text),
  public.revoke_agent_token(text),
  public.dismiss_photo_request(text)
  from public, anon;
grant execute on function
  public.create_agent_token(text, text),
  public.revoke_agent_token(text),
  public.dismiss_photo_request(text)
  to authenticated;

revoke execute on function
  public.close_photo_request_on_product_change(),
  public.release_agent_photo_on_delete()
  from public, anon, authenticated;

revoke execute on function
  public.authenticate_agent_token(text, boolean),
  public.agent_run_active(),
  public.agent_daily_limit(text),
  public.consume_agent_quota(text, bigint),
  public.agent_quota_left(),
  public.start_agent_run(text, text, text),
  public.finish_agent_run(text, text),
  public.agent_products_todo(),
  public.agent_import_file_open(public.receipt_import_files),
  public.agent_imports_for_owner(),
  public.agent_work_summary(),
  public.agent_import_files(text[], integer),
  public.agent_submit_receipt(text, jsonb),
  public.agent_reject_receipt(text, text, text),
  public.agent_products_without_card(text, text, text, date, text, integer, integer),
  public.log_product_lookups(text, jsonb),
  public.agent_card_snapshot(public.packaged_products),
  public.search_agent_cards(text, text, text, text, integer),
  public.match_agent_card(text, text, text),
  public.save_agent_card(text, jsonb, text[], text, text, text, boolean),
  public.reserve_agent_photo_upload(text, bigint),
  public.release_agent_photo_upload(text),
  public.attach_agent_card_photo(jsonb, text, text, text),
  public.resolve_packaging_inbox_file(text, text, text, text),
  public.undo_agent_card_batch(text, boolean),
  public.request_product_photos(jsonb),
  public.list_photo_requests(),
  public.resolve_photo_request(text, text)
  from public, anon, authenticated;
grant execute on function
  public.authenticate_agent_token(text, boolean),
  public.agent_run_active(),
  public.agent_daily_limit(text),
  public.consume_agent_quota(text, bigint),
  public.agent_quota_left(),
  public.start_agent_run(text, text, text),
  public.finish_agent_run(text, text),
  public.agent_products_todo(),
  public.agent_import_file_open(public.receipt_import_files),
  public.agent_imports_for_owner(),
  public.agent_work_summary(),
  public.agent_import_files(text[], integer),
  public.agent_submit_receipt(text, jsonb),
  public.agent_reject_receipt(text, text, text),
  public.agent_products_without_card(text, text, text, date, text, integer, integer),
  public.log_product_lookups(text, jsonb),
  public.agent_card_snapshot(public.packaged_products),
  public.search_agent_cards(text, text, text, text, integer),
  public.match_agent_card(text, text, text),
  public.save_agent_card(text, jsonb, text[], text, text, text, boolean),
  public.reserve_agent_photo_upload(text, bigint),
  public.release_agent_photo_upload(text),
  public.attach_agent_card_photo(jsonb, text, text, text),
  public.resolve_packaging_inbox_file(text, text, text, text),
  public.undo_agent_card_batch(text, boolean),
  public.request_product_photos(jsonb),
  public.list_photo_requests(),
  public.resolve_photo_request(text, text)
  to service_role;
