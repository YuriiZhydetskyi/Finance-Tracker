-- Telegram notifications and waking Claude (ADR-0038).
--
-- Two small queues share one Edge Function, agent-dispatch:
--   * notifications -> notification_deliveries: an outbox of Telegram messages;
--   * agent_wakeup_requests -> agent_wakeups: reasons to start one Claude cloud run.
-- pg_cron looks at both every 30 seconds inside Postgres and calls the function
-- only when something is due, so an idle day costs no Edge Function invocation.
--
-- Neither Telegram nor the Claude /fire endpoint has an idempotency key. Claims
-- are therefore taken under a lock before the HTTP call, and an unknown outcome
-- is a state of its own: a message is sent again (a duplicate is harmless), a
-- run is not (it costs subscription quota) until agent_runs shows it never began.

-- ── 1. Tables ───────────────────────────────────────────────────────────────

create table public.telegram_recipients (
  id              bigint generated always as identity primary key,
  owner_email     text not null unique references public.app_users(email) on delete cascade,
  chat_id         bigint not null unique,
  kinds           text[] not null default array['photo_request', 'attention', 'advice', 'info']
                    check (kinds <@ array['photo_request', 'attention', 'advice', 'info']),
  linked_at       timestamptz not null default now(),
  unreachable_at  timestamptz
);

create table public.telegram_link_codes (
  code_hash    text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  owner_email  text not null references public.app_users(email) on delete cascade,
  expires_at   timestamptz not null,
  used_at      timestamptz,
  created_at   timestamptz not null default now()
);

create index idx_telegram_link_codes_owner
  on public.telegram_link_codes (owner_email, created_at desc);

create table public.notifications (
  id          text primary key default gen_random_uuid()::text,
  kind        text not null check (kind in ('photo_request', 'attention', 'advice', 'info', 'test')),
  title       text not null check (length(title) between 1 and 200),
  body        text not null default '' check (length(body) <= 8000),
  url         text check (url is null or length(url) <= 2000),
  dedupe_key  text unique check (dedupe_key is null or length(dedupe_key) <= 200),
  created_at  timestamptz not null default now()
);

create index idx_notifications_created on public.notifications (created_at);

create table public.notification_deliveries (
  id               bigint generated always as identity primary key,
  notification_id  text not null references public.notifications(id) on delete cascade,
  recipient_id     bigint not null references public.telegram_recipients(id) on delete cascade,
  status           text not null default 'pending'
                     check (status in ('pending', 'sending', 'sent', 'failed', 'expired')),
  attempts         integer not null default 0 check (attempts >= 0),
  next_attempt_at  timestamptz not null default now(),
  claim_id         uuid,
  lease_until      timestamptz,
  sent_at          timestamptz,
  last_error       text check (last_error is null or length(last_error) <= 200),
  created_at       timestamptz not null default now(),
  unique (notification_id, recipient_id)
);

create index idx_notification_deliveries_open
  on public.notification_deliveries (id)
  where status in ('pending', 'sending');
create index idx_notification_deliveries_recipient
  on public.notification_deliveries (recipient_id);

create table public.agent_wakeups (
  id                 text primary key default gen_random_uuid()::text,
  status             text not null default 'firing'
                       check (status in ('firing', 'started', 'unknown', 'failed')),
  -- {"reason_code": count}; never names, files or addresses.
  reasons            jsonb not null default '{}'::jsonb,
  -- False only when the endpoint certainly created no session. Everything else
  -- counts towards the minimum gap and the daily cap.
  may_have_started   boolean not null default true,
  http_status        integer,
  session_url        text check (session_url is null or session_url ~ '^https://claude\.ai/'),
  error              text check (error is null or length(error) <= 200),
  created_at         timestamptz not null default now(),
  finished_at        timestamptz
);

create index idx_agent_wakeups_created on public.agent_wakeups (created_at desc);
create index idx_agent_wakeups_open
  on public.agent_wakeups (created_at)
  where status in ('firing', 'unknown');

-- Holds only live requests: a started run deletes the ones it was fired for.
create table public.agent_wakeup_requests (
  id          bigint generated always as identity primary key,
  reason      text not null check (reason ~ '^[a-z][a-z0-9_]{0,39}$'),
  dedupe_key  text check (dedupe_key is null or length(dedupe_key) <= 200),
  wakeup_id   text references public.agent_wakeups(id) on delete set null,
  created_at  timestamptz not null default now()
);

create unique index agent_wakeup_requests_pending_key_uniq
  on public.agent_wakeup_requests (dedupe_key)
  where wakeup_id is null;
create index idx_agent_wakeup_requests_wakeup
  on public.agent_wakeup_requests (wakeup_id)
  where wakeup_id is not null;

create table public.agent_dispatch_state (
  id                      boolean primary key default true check (id),
  telegram_status         text not null default 'unknown'
                            check (telegram_status in ('unknown', 'ready', 'missing', 'rejected')),
  telegram_checked_at     timestamptz,
  telegram_bot_username   text check (telegram_bot_username ~ '^[A-Za-z0-9_]{5,32}$'),
  telegram_retry_at       timestamptz,
  claude_status           text not null default 'unknown'
                            check (claude_status in ('unknown', 'ready', 'missing', 'rejected')),
  claude_checked_at       timestamptz,
  claude_failures         integer not null default 0,
  claude_retry_at         timestamptz,
  min_gap_minutes         integer not null default 10 check (min_gap_minutes between 1 and 1440),
  daily_cap               integer not null default 12 check (daily_cap between 0 and 100),
  app_url                 text,
  check_requested_at      timestamptz,
  last_invoked_at         timestamptz,
  unanswered_invocations  integer not null default 0
);

-- PostgREST sessions on Supabase load safeupdate, which refuses an UPDATE without
-- a WHERE clause even inside a function, hence `where id` on this one-row table.
insert into public.agent_dispatch_state default values;

comment on table public.agent_dispatch_state is
  'One row. What agent-dispatch last reported about its secrets, back-off timers, and the two limits on Claude runs (min_gap_minutes, daily_cap), which the owner may change in Studio.';
comment on column public.agent_dispatch_state.unanswered_invocations is
  'Calls to agent-dispatch since it last reported in. Spaces the calls out when the function is missing or broken.';
comment on column public.telegram_recipients.unreachable_at is
  'Telegram said the bot is blocked or the chat is gone. Nothing is queued for this chat until it sends /start again.';

-- ── 2. Row-level security ───────────────────────────────────────────────────

alter table public.telegram_recipients     enable row level security;
alter table public.telegram_link_codes     enable row level security;
alter table public.notifications           enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.agent_wakeups           enable row level security;
alter table public.agent_wakeup_requests   enable row level security;
alter table public.agent_dispatch_state    enable row level security;

revoke all on
  public.telegram_recipients, public.telegram_link_codes, public.notifications,
  public.notification_deliveries, public.agent_wakeups, public.agent_wakeup_requests,
  public.agent_dispatch_state
  from public, anon, authenticated;
grant all on
  public.telegram_recipients, public.telegram_link_codes, public.notifications,
  public.notification_deliveries, public.agent_wakeups, public.agent_wakeup_requests,
  public.agent_dispatch_state
  to service_role;

-- chat_id is not granted: the browser has no use for it.
grant select (owner_email, kinds, linked_at, unreachable_at)
  on public.telegram_recipients to authenticated;
grant select on public.agent_wakeups to authenticated;

create policy "owner_read_telegram_recipients"
  on public.telegram_recipients for select to authenticated
  using (
    (select public.is_allowed_user())
    and owner_email = (select auth.jwt() ->> 'email')
  );

create policy "allowlist_read_agent_wakeups"
  on public.agent_wakeups for select to authenticated
  using ((select public.is_allowed_user()));

-- ── 3. Queueing: called by other parts and by the triggers below ────────────

create function public.enqueue_notification(
  p_kind text,
  p_title text,
  p_body text,
  p_url text default null,
  p_dedupe_key text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := nullif(btrim(p_dedupe_key), '');
  v_id text;
begin
  if p_kind is null or p_kind not in ('photo_request', 'attention', 'advice', 'info') then
    raise exception 'Invalid notification kind';
  end if;
  if coalesce(btrim(p_title), '') = '' then
    raise exception 'Notification title is required';
  end if;
  -- Resolved against agent_dispatch_state.app_url when it is sent. Only the app
  -- itself: the text behind a message may come from an untrusted document.
  if p_url is not null
     and (length(p_url) > 2000 or p_url !~ '^/([^/\\[:space:]][^[:space:]]*)?$') then
    raise exception 'Notification url must be an app path';
  end if;
  if length(v_key) > 200 then
    v_key := encode(extensions.digest(v_key, 'sha256'), 'hex');
  end if;

  if v_key is not null
     and exists (select 1 from public.notifications n where n.dedupe_key = v_key) then
    return null;
  end if;
  -- A misled or leaked agent token must not be able to flood the chat.
  if (
    select count(*) from public.notifications n
    where n.created_at > now() - interval '1 day' and n.kind <> 'test'
  ) >= 60 then
    raise exception 'Notification rate limit exceeded';
  end if;
  delete from public.notifications where created_at < now() - interval '180 days';

  insert into public.notifications (kind, title, body, url, dedupe_key)
  values (p_kind, left(btrim(p_title), 200), left(coalesce(p_body, ''), 8000), p_url, v_key)
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  if v_id is null then return null; end if;

  insert into public.notification_deliveries (notification_id, recipient_id)
  select v_id, r.id
  from public.telegram_recipients r
  where p_kind = any (r.kinds) and r.unreachable_at is null;
  return v_id;
end;
$$;

comment on function public.enqueue_notification(text, text, text, text, text) is
  'Queues one Telegram message per linked user who receives this kind. Returns NULL for a repeated dedupe key. Titles are cut at 200 and bodies at 8000 characters; at most 60 notifications per day.';

create function public.request_agent_wakeup(
  p_reason text,
  p_dedupe_key text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One run reads everything that waits, so more requests would add nothing.
  if (
    select count(*) from public.agent_wakeup_requests r where r.wakeup_id is null
  ) >= 500 then
    return;
  end if;
  insert into public.agent_wakeup_requests (reason, dedupe_key)
  values (
    -- The reason is sent to the Claude endpoint, so only a code may pass.
    case when p_reason ~ '^[a-z][a-z0-9_]{0,39}$' then p_reason else 'other' end,
    left(nullif(btrim(p_dedupe_key), ''), 200)
  )
  on conflict (dedupe_key) where wakeup_id is null do nothing;
end;
$$;

comment on function public.request_agent_wakeup(text, text) is
  'Asks for one Claude cloud run. p_reason is a snake_case code (anything else becomes "other"). A dedupe key is a no-op while an equal one is still pending; after a run was started for it, it wakes Claude again.';

revoke execute on function public.enqueue_notification(text, text, text, text, text)
  from public, anon, authenticated;
revoke execute on function public.request_agent_wakeup(text, text)
  from public, anon, authenticated;
grant execute on function public.enqueue_notification(text, text, text, text, text) to service_role;
grant execute on function public.request_agent_wakeup(text, text) to service_role;

-- ── 4. Wake-up sources ──────────────────────────────────────────────────────
-- Every trigger function swallows its own errors: waking Claude is never a
-- reason to lose a receipt.

-- Products of a receipt that still lack a card and could get one. The exclusion
-- rule is asked per line because a brand-new row has not been through
-- apply_packaging_exclusion_rule() yet.
create function public.receipt_needs_packaging_cards(p_receipt_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.items i
    join public.products p on p.id = i.product_id
    where i.receipt_id = p_receipt_id
      and i.total_orig > 0
      and p.packaged_product_id is null
      and not p.packaging_not_applicable
      and not public.is_deposit_product(p.category, p.name)
      and public.packaging_exclusion_reason(
        p.category, p.name, 1, case when i.qty = trunc(i.qty) then 0 else 1 end
      ) is null
      and not exists (
        select 1 from public.photo_requests q
        where q.product_id = p.id and q.status = 'dismissed'
      )
      -- Claude has settled it: loose produce, a bag, nothing with a label.
      and not exists (
        select 1 from public.product_lookup_log l
        where l.product_id = p.id and l.outcome = 'not_needed'
      )
  );
$$;

-- Claude submitted this receipt, so the run that did it looks for the cards too.
-- The link through receipt_id is made after the receipt row, and for a receipt
-- saved by hand from review even in a later transaction; the Storage path is
-- there from the start.
create function public.receipt_submitted_by_agent(p_receipt_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.receipts r
    join public.receipt_import_files f on f.receipt_id = r.id or f.storage_path = r.photo_path
    where r.id = p_receipt_id and f.agent_submitted_at is not null
  );
$$;

create function public.wake_agent_for_import_file()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.request_agent_wakeup(
    'receipt_awaiting_recognition', 'receipt_import_file:' || new.id
  );
  return null;
exception when others then
  raise warning 'agent wake-up skipped for an import file (%)', sqlstate;
  return null;
end;
$$;

create function public.wake_agent_for_packaging_file()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.request_agent_wakeup('packaging_photo', 'packaging_inbox_file:' || new.id);
  return null;
exception when others then
  raise warning 'agent wake-up skipped for a packaging file (%)', sqlstate;
  return null;
end;
$$;

create function public.wake_agent_for_receipt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A backlog import creates receipts with old dates. Their packaging is long
  -- gone, so they wait for the next run instead of causing one.
  if new.date between current_date - 7 and current_date + 1
     and not public.receipt_submitted_by_agent(new.id)
     and public.receipt_needs_packaging_cards(new.id) then
    perform public.request_agent_wakeup('receipt_without_cards', 'receipt:' || new.id);
  end if;
  return null;
exception when others then
  raise warning 'agent wake-up skipped for a receipt (%)', sqlstate;
  return null;
end;
$$;

revoke execute on function public.receipt_needs_packaging_cards(text)
  from public, anon, authenticated;
revoke execute on function public.receipt_submitted_by_agent(text) from public, anon, authenticated;
revoke execute on function public.wake_agent_for_import_file() from public, anon, authenticated;
revoke execute on function public.wake_agent_for_packaging_file() from public, anon, authenticated;
revoke execute on function public.wake_agent_for_receipt() from public, anon, authenticated;

create trigger trg_receipt_import_file_wake_agent_insert
  after insert on public.receipt_import_files
  for each row when (new.status = 'awaiting_agent')
  execute function public.wake_agent_for_import_file();

create trigger trg_receipt_import_file_wake_agent_update
  after update on public.receipt_import_files
  for each row when (new.status = 'awaiting_agent' and old.status is distinct from new.status)
  execute function public.wake_agent_for_import_file();

create trigger trg_packaging_inbox_file_wake_agent
  after insert on public.packaging_inbox_files
  for each row when (new.status = 'new')
  execute function public.wake_agent_for_packaging_file();

-- Deferred to commit: the receipt row is written before its items, and the
-- import file is linked to it last.
create constraint trigger trg_receipt_wake_agent
  after insert on public.receipts
  deferrable initially deferred
  for each row execute function public.wake_agent_for_receipt();

-- ── 5. What is due ──────────────────────────────────────────────────────────

-- Why no run is starting right now, or NULL when one should. Used by the cron
-- tick, by the claim and by the settings page, so all three agree.
create function public.agent_wakeup_queue_state(
  out pending_count integer,
  out pending_reasons jsonb,
  out blocker text,
  out next_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state public.agent_dispatch_state%rowtype;
  v_oldest timestamptz;
  v_at timestamptz;
begin
  select * into v_state from public.agent_dispatch_state;
  select coalesce(sum(g.n), 0)::integer, coalesce(jsonb_object_agg(g.reason, g.n), '{}'), min(g.oldest)
  into pending_count, pending_reasons, v_oldest
  from (
    select r.reason, count(*) as n, min(r.created_at) as oldest
    from public.agent_wakeup_requests r
    where r.wakeup_id is null
    group by r.reason
  ) g;

  select min(w.created_at) + interval '10 minutes' into v_at
  from public.agent_wakeups w where w.status in ('firing', 'unknown');
  if v_at is not null then blocker := 'outcome_unknown'; next_at := v_at; return; end if;

  if pending_count = 0 then blocker := 'idle'; return; end if;

  -- Secrets that were missing or refused are looked at again after six hours,
  -- so a fix takes effect even if nobody opens the settings page.
  v_at := v_state.claude_checked_at + interval '6 hours';
  if v_state.claude_status in ('missing', 'rejected') and v_at > now() then
    blocker := case v_state.claude_status when 'missing' then 'not_configured' else 'rejected' end;
    next_at := v_at;
    return;
  end if;

  if v_state.claude_retry_at > now() then
    blocker := 'backoff'; next_at := v_state.claude_retry_at; return;
  end if;

  if public.agent_run_active() then blocker := 'run_active'; return; end if;

  -- The gap also covers the minutes a fresh cloud session needs before it
  -- reports in and agent_run_active() turns true.
  select max(w.created_at) + make_interval(mins => v_state.min_gap_minutes) into v_at
  from public.agent_wakeups w where w.may_have_started;
  if v_at > now() then blocker := 'min_gap'; next_at := v_at; return; end if;

  if (
    select count(*) from public.agent_wakeups w
    where w.may_have_started and w.created_at > now() - interval '1 day'
  ) >= v_state.daily_cap then
    select min(w.created_at) + interval '1 day' into next_at
    from public.agent_wakeups w
    where w.may_have_started and w.created_at > now() - interval '1 day';
    blocker := 'daily_cap';
    return;
  end if;

  -- Files of one scan session arrive one by one; one run should see them all.
  v_at := v_oldest + interval '45 seconds';
  if v_at > now() then blocker := 'collecting'; next_at := v_at; return; end if;
end;
$$;

create function public.notification_delivery_due()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (
      s.telegram_status in ('unknown', 'ready')
      or s.telegram_checked_at is null
      or s.telegram_checked_at <= now() - interval '6 hours'
    )
    and (s.telegram_retry_at is null or s.telegram_retry_at <= now())
    and exists (
      select 1 from public.notification_deliveries d
      where (d.status = 'pending' and d.next_attempt_at <= now())
         or (d.status = 'sending' and d.lease_until <= now())
    )
  from public.agent_dispatch_state s;
$$;

-- Puts the requests of a wake-up that did not happen back into the queue.
create function public.release_agent_wakeup_requests(p_wakeup_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.agent_wakeup_requests r
  where r.wakeup_id = p_wakeup_id
    and exists (
      select 1 from public.agent_wakeup_requests p
      where p.wakeup_id is null and p.dedupe_key = r.dedupe_key
    );
  update public.agent_wakeup_requests set wakeup_id = null where wakeup_id = p_wakeup_id;
end;
$$;

-- A run can end before its files are done: subscription limit, broken
-- environment, daily limit of agent-api. Its requests are gone by then, so files
-- that still wait hours later ask again. The pause is 3, 6, 12, then 24 hours and
-- starts over once Claude gets something done; at most four such wake-ups a day.
-- A setup that is broken for good therefore costs one short run a day.
create function public.requeue_agent_leftovers()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quiet_since timestamptz;
  v_progress_at timestamptz;
  v_retries integer;
  v_retries_today integer;
begin
  -- Any request, pending or being fired, leads to a run that reads everything.
  if exists (select 1 from public.agent_wakeup_requests) or public.agent_run_active() then
    return;
  end if;

  select min(w.created_at) into v_quiet_since
  from (
    select f.created_at from public.receipt_import_files f where f.status = 'awaiting_agent'
    union all
    select p.created_at from public.packaging_inbox_files p where p.status = 'new'
  ) w;
  if v_quiet_since is null then return; end if;

  -- A session that dies before it registers leaves only its wake-up behind.
  select greatest(
    v_quiet_since,
    (select max(coalesce(r.finished_at, r.heartbeat_at)) from public.agent_runs r),
    (select max(w.created_at) from public.agent_wakeups w where w.may_have_started)
  ) into v_quiet_since;
  if v_quiet_since > now() - interval '3 hours' then return; end if;

  select greatest(
    (select max(f.agent_submitted_at) from public.receipt_import_files f),
    (select max(p.processed_at) from public.packaging_inbox_files p)
  ) into v_progress_at;
  select
    count(*) filter (where v_progress_at is null or w.created_at > v_progress_at),
    count(*) filter (where w.created_at > now() - interval '1 day')
  into v_retries, v_retries_today
  from public.agent_wakeups w
  where w.may_have_started and w.reasons ? 'still_waiting';
  if v_retries_today >= 4
     or v_quiet_since > now() - interval '3 hours' * power(2, least(v_retries, 3)) then
    return;
  end if;

  -- The keys of the original requests, so a file is never asked for twice and
  -- its request goes away as soon as the file is done.
  perform public.request_agent_wakeup('still_waiting', w.key)
  from (
    select 'receipt_import_file:' || f.id as key
    from public.receipt_import_files f where f.status = 'awaiting_agent'
    union all
    select 'packaging_inbox_file:' || p.id
    from public.packaging_inbox_files p where p.status = 'new'
  ) w;
end;
$$;

-- Everything that changes by the passage of time alone. Runs inside Postgres,
-- so it never costs an Edge Function call.
create function public.settle_agent_dispatch()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wakeup record;
begin
  -- A photo request that arrives a day late is noise.
  update public.notification_deliveries
  set status = 'expired', claim_id = null, lease_until = null
  where status in ('pending', 'sending')
    and created_at <= now() - interval '1 day'
    and (lease_until is null or lease_until <= now());
  update public.notification_deliveries
  set status = 'failed', last_error = 'no_confirmation', claim_id = null, lease_until = null
  where status = 'sending' and lease_until <= now() and attempts >= 8;

  -- An interrupted or unanswered /fire: the run registers itself in agent_runs
  -- if it exists. Only when none has appeared may the request be tried again.
  for v_wakeup in
    select w.id, w.created_at from public.agent_wakeups w
    where w.status in ('firing', 'unknown')
    for update
  loop
    if exists (select 1 from public.agent_runs r where r.started_at >= v_wakeup.created_at) then
      update public.agent_wakeups
      set status = 'started', finished_at = now() where id = v_wakeup.id;
      delete from public.agent_wakeup_requests where wakeup_id = v_wakeup.id;
    elsif v_wakeup.created_at <= now() - interval '10 minutes' then
      update public.agent_wakeups
      set status = 'failed', error = coalesce(error, 'no_run_appeared'), finished_at = now()
      where id = v_wakeup.id;
      -- These come back by themselves, after a growing pause.
      delete from public.agent_wakeup_requests
      where wakeup_id = v_wakeup.id and reason = 'still_waiting';
      perform public.release_agent_wakeup_requests(v_wakeup.id);
    end if;
  end loop;

  -- What an earlier run has already dealt with does not need another one.
  delete from public.agent_wakeup_requests r
  where r.wakeup_id is null
    and case split_part(r.dedupe_key, ':', 1)
      when 'receipt_import_file' then not exists (
        select 1 from public.receipt_import_files f
        where f.id = split_part(r.dedupe_key, ':', 2) and f.status = 'awaiting_agent'
      )
      when 'packaging_inbox_file' then not exists (
        select 1 from public.packaging_inbox_files f
        where f.id = split_part(r.dedupe_key, ':', 2) and f.status = 'new'
      )
      when 'receipt' then
        public.receipt_submitted_by_agent(split_part(r.dedupe_key, ':', 2))
        or not public.receipt_needs_packaging_cards(split_part(r.dedupe_key, ':', 2))
      else false
    end;

  perform public.requeue_agent_leftovers();
end;
$$;

create function public.invoke_agent_dispatch()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_token text;
begin
  select
    max(s.decrypted_secret) filter (where s.name = 'project_url'),
    max(s.decrypted_secret) filter (where s.name = 'receipt_import_cron_token')
  into v_url, v_token
  from vault.decrypted_secrets s
  where s.name in ('project_url', 'receipt_import_cron_token');
  if v_url is null or v_token is null then return false; end if;

  perform net.http_post(
    url := v_url || '/functions/v1/agent-dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  update public.agent_dispatch_state
  set last_invoked_at = now(), unanswered_invocations = unanswered_invocations + 1
  where id;
  return true;
end;
$$;

create function public.run_agent_dispatch_tick()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state public.agent_dispatch_state%rowtype;
begin
  -- Same lock order as claim_agent_wakeup(), or the two could deadlock.
  select * into v_state from public.agent_dispatch_state for update;
  perform public.settle_agent_dispatch();
  if not public.notification_delivery_due()
     and (select q.blocker from public.agent_wakeup_queue_state() q) is not null then
    return false;
  end if;
  if v_state.last_invoked_at + least(
    interval '20 seconds' * power(2, least(v_state.unanswered_invocations, 8)),
    interval '1 hour'
  ) > now() then
    return false;
  end if;
  return public.invoke_agent_dispatch();
end;
$$;

revoke execute on function public.agent_wakeup_queue_state() from public, anon, authenticated;
revoke execute on function public.notification_delivery_due() from public, anon, authenticated;
revoke execute on function public.release_agent_wakeup_requests(text)
  from public, anon, authenticated;
revoke execute on function public.requeue_agent_leftovers() from public, anon, authenticated;
revoke execute on function public.settle_agent_dispatch() from public, anon, authenticated;
revoke execute on function public.invoke_agent_dispatch() from public, anon, authenticated;
revoke execute on function public.run_agent_dispatch_tick() from public, anon, authenticated;

-- ── 6. RPCs of the agent-dispatch function (service_role) ───────────────────

-- First call of every invocation. Returns true when the bot token should be
-- checked with getMe, which also yields the username the deep link needs.
create function public.begin_agent_dispatch(
  p_telegram_configured boolean,
  p_claude_configured boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state public.agent_dispatch_state%rowtype;
  v_asked boolean;
begin
  select * into v_state from public.agent_dispatch_state for update;
  v_asked := v_state.check_requested_at is not null;

  -- A refusal stays until somebody asks for a new look or six hours pass. Its
  -- time is kept, or every invocation would push the retry further away.
  if not p_telegram_configured then
    v_state.telegram_status := 'missing';
    v_state.telegram_checked_at := now();
  elsif v_state.telegram_status = 'missing' or (
    v_state.telegram_status = 'rejected'
    and (v_asked or v_state.telegram_checked_at <= now() - interval '6 hours')
  ) then
    v_state.telegram_status := 'unknown';
    v_state.telegram_checked_at := now();
  end if;

  if not p_claude_configured then
    v_state.claude_status := 'missing';
    v_state.claude_checked_at := now();
  elsif v_state.claude_status <> 'rejected' or v_asked
     or v_state.claude_checked_at <= now() - interval '6 hours' then
    v_state.claude_status := 'ready';
    v_state.claude_checked_at := now();
  end if;

  update public.agent_dispatch_state
  set telegram_status = v_state.telegram_status,
      telegram_checked_at = v_state.telegram_checked_at,
      claude_status = v_state.claude_status,
      claude_checked_at = v_state.claude_checked_at,
      check_requested_at = null,
      unanswered_invocations = 0
  where id;

  return p_telegram_configured
    and (v_asked or v_state.telegram_status = 'unknown')
    and v_state.telegram_status <> 'rejected';
end;
$$;

create function public.record_telegram_bot(p_accepted boolean, p_bot_username text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.agent_dispatch_state
  set telegram_status = case when p_accepted then 'ready' else 'rejected' end,
      telegram_checked_at = now(),
      telegram_bot_username = case when p_accepted then p_bot_username end
  where id;
$$;

-- One message at a time, so the lease only has to outlive one HTTP call.
create function public.claim_notification_delivery()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_claim uuid := gen_random_uuid();
begin
  if not public.notification_delivery_due() then return null; end if;
  select d.id into v_id
  from public.notification_deliveries d
  where (d.status = 'pending' and d.next_attempt_at <= now())
     or (d.status = 'sending' and d.lease_until <= now())
  order by d.id
  limit 1
  for update skip locked;
  if not found then return null; end if;

  update public.notification_deliveries
  set status = 'sending', attempts = attempts + 1, claim_id = v_claim,
      lease_until = now() + interval '1 minute'
  where id = v_id;

  return (
    select jsonb_build_object(
      'delivery_id', d.id, 'claim_id', v_claim, 'chat_id', r.chat_id,
      'title', n.title, 'body', n.body, 'url', n.url, 'app_url', s.app_url
    )
    from public.notification_deliveries d
    join public.notifications n on n.id = d.notification_id
    join public.telegram_recipients r on r.id = d.recipient_id
    cross join public.agent_dispatch_state s
    where d.id = v_id
  );
end;
$$;

create function public.complete_notification_delivery(
  p_delivery_id bigint,
  p_claim_id uuid,
  p_outcome text,
  p_error text default null,
  p_retry_after_seconds integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delivery public.notification_deliveries%rowtype;
  v_retry_at timestamptz;
begin
  -- A claim whose lease ran out belongs to whoever took it over.
  select * into v_delivery from public.notification_deliveries
  where id = p_delivery_id and claim_id = p_claim_id and status = 'sending'
  for update;
  if not found then return; end if;

  if p_outcome = 'sent' then
    update public.notification_deliveries
    set status = 'sent', sent_at = now(), last_error = null, claim_id = null, lease_until = null
    where id = p_delivery_id;
  elsif p_outcome in ('rate_limited', 'token_rejected') then
    -- Not this message's fault, so the attempt is not counted.
    v_retry_at := now() + make_interval(
      secs => least(greatest(coalesce(p_retry_after_seconds, 30), 1), 86400)
    );
    update public.notification_deliveries
    set status = 'pending', attempts = greatest(attempts - 1, 0),
        next_attempt_at = case when p_outcome = 'rate_limited' then v_retry_at else now() end,
        last_error = left(p_error, 200), claim_id = null, lease_until = null
    where id = p_delivery_id;
    if p_outcome = 'rate_limited' then
      update public.agent_dispatch_state set telegram_retry_at = v_retry_at where id;
    else
      perform public.record_telegram_bot(false);
    end if;
  elsif p_outcome = 'retry' and v_delivery.attempts < 8 then
    update public.notification_deliveries
    set status = 'pending',
        next_attempt_at = now()
          + least(interval '1 minute' * power(2, v_delivery.attempts - 1), interval '1 hour'),
        last_error = left(p_error, 200), claim_id = null, lease_until = null
    where id = p_delivery_id;
  elsif p_outcome in ('retry', 'failed', 'unreachable') then
    update public.notification_deliveries
    set status = 'failed', last_error = left(p_error, 200), claim_id = null, lease_until = null
    where id = p_delivery_id;
    if p_outcome = 'unreachable' then
      update public.telegram_recipients
      set unreachable_at = now() where id = v_delivery.recipient_id;
      update public.notification_deliveries
      set status = 'failed', last_error = 'unreachable'
      where recipient_id = v_delivery.recipient_id and status = 'pending';
    end if;
  else
    raise exception 'Unknown delivery outcome';
  end if;
end;
$$;

-- Takes everything that is pending as one wake-up, or returns NULL. The state
-- row lock makes overlapping invocations wait and then see the first one's claim.
create function public.claim_agent_wakeup()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id text;
  v_reasons jsonb;
begin
  perform 1 from public.agent_dispatch_state for update;
  perform public.settle_agent_dispatch();
  if (select q.blocker from public.agent_wakeup_queue_state() q) is not null then
    return null;
  end if;
  delete from public.agent_wakeups where created_at < now() - interval '180 days';

  insert into public.agent_wakeups default values returning id into v_id;
  with taken as (
    update public.agent_wakeup_requests set wakeup_id = v_id
    where wakeup_id is null
    returning reason
  )
  select jsonb_object_agg(g.reason, g.n) into v_reasons
  from (select t.reason, count(*) as n from taken t group by t.reason) g;
  update public.agent_wakeups set reasons = v_reasons where id = v_id;
  return jsonb_build_object('id', v_id, 'reasons', v_reasons);
end;
$$;

-- p_outcome:
--   started   a session was created
--   failed    certainly no session, worth retrying (rate limit, overload)
--   rejected  certainly no session, and retrying the same request cannot help
--   unknown   no usable answer; settle_agent_dispatch() finds out from agent_runs
create function public.complete_agent_wakeup(
  p_wakeup_id text,
  p_outcome text,
  p_http_status integer default null,
  p_session_url text default null,
  p_error text default null,
  p_retry_after_seconds integer default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_outcome not in ('started', 'failed', 'rejected', 'unknown') then
    raise exception 'Unknown wake-up outcome';
  end if;
  perform 1 from public.agent_dispatch_state for update;

  if p_outcome = 'started' then
    -- settle_agent_dispatch() may have seen the run before this answer arrived.
    update public.agent_wakeups
    set status = 'started', http_status = p_http_status, session_url = p_session_url,
        error = null, finished_at = now()
    where id = p_wakeup_id and status in ('firing', 'unknown', 'started');
    if not found then return; end if;
    delete from public.agent_wakeup_requests where wakeup_id = p_wakeup_id;
    update public.agent_dispatch_state
    set claude_failures = 0, claude_retry_at = null,
        claude_status = 'ready', claude_checked_at = now()
    where id;
    return;
  end if;

  update public.agent_wakeups
  set status = case when p_outcome = 'unknown' then 'unknown' else 'failed' end,
      may_have_started = (p_outcome = 'unknown'),
      http_status = p_http_status, error = left(p_error, 200),
      finished_at = case when p_outcome = 'unknown' then null else now() end
  where id = p_wakeup_id and status = 'firing';
  if not found or p_outcome = 'unknown' then return; end if;

  perform public.release_agent_wakeup_requests(p_wakeup_id);
  if p_outcome = 'failed' then
    update public.agent_dispatch_state
    set claude_failures = claude_failures + 1,
        claude_retry_at = now() + greatest(
          make_interval(secs => least(greatest(coalesce(p_retry_after_seconds, 0), 0), 86400)),
          least(interval '1 minute' * power(2, least(claude_failures, 6)), interval '1 hour')
        )
    where id;
  else
    update public.agent_dispatch_state
    set claude_status = 'rejected', claude_checked_at = now()
    where id;
    begin
      perform public.enqueue_notification(
        'attention',
        'Claude не запускається',
        'Запит на запуск відхилено (HTTP ' || coalesce(p_http_status::text, '?') || '). '
          || 'Перевір, чи увімкнене заплановане завдання Claude і чи правильні '
          || 'CLAUDE_FIRE_URL та CLAUDE_FIRE_TOKEN. Після виправлення відкрий налаштування.',
        '/settings',
        'claude-fire-rejected:' || current_date
      );
    exception when others then
      raise warning 'could not report the refused wake-up (%)', sqlstate;
    end;
  end if;
end;
$$;

revoke execute on function public.begin_agent_dispatch(boolean, boolean)
  from public, anon, authenticated;
revoke execute on function public.record_telegram_bot(boolean, text)
  from public, anon, authenticated;
revoke execute on function public.claim_notification_delivery() from public, anon, authenticated;
revoke execute on function public.complete_notification_delivery(bigint, uuid, text, text, integer)
  from public, anon, authenticated;
revoke execute on function public.claim_agent_wakeup() from public, anon, authenticated;
revoke execute on function public.complete_agent_wakeup(text, text, integer, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.begin_agent_dispatch(boolean, boolean) to service_role;
grant execute on function public.record_telegram_bot(boolean, text) to service_role;
grant execute on function public.claim_notification_delivery() to service_role;
grant execute on function public.complete_notification_delivery(bigint, uuid, text, text, integer)
  to service_role;
grant execute on function public.claim_agent_wakeup() to service_role;
grant execute on function public.complete_agent_wakeup(text, text, integer, text, text, integer)
  to service_role;

-- ── 7. RPCs of the telegram-webhook function (service_role) ─────────────────

create function public.link_telegram_chat(p_chat_id bigint, p_code_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code public.telegram_link_codes%rowtype;
begin
  select * into v_code from public.telegram_link_codes
  where code_hash = p_code_hash for update;
  if not found or v_code.expires_at <= now() then return false; end if;
  if v_code.used_at is not null then
    -- Telegram repeats an update whose answer got lost; the chat that used the
    -- code hears "linked" again, any other chat is refused.
    return exists (
      select 1 from public.telegram_recipients r
      where r.owner_email = v_code.owner_email and r.chat_id = p_chat_id
    );
  end if;

  update public.telegram_link_codes set used_at = now() where code_hash = p_code_hash;
  -- One chat belongs to one user: the newest code wins, or that person would
  -- get every message twice.
  delete from public.telegram_recipients
  where chat_id = p_chat_id and owner_email <> v_code.owner_email;
  insert into public.telegram_recipients (owner_email, chat_id)
  values (v_code.owner_email, p_chat_id)
  on conflict (owner_email) do update
  set chat_id = excluded.chat_id, linked_at = now(), unreachable_at = null;
  return true;
end;
$$;

create function public.stop_telegram_chat(p_chat_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.telegram_recipients where chat_id = p_chat_id;
  return found;
end;
$$;

-- "Restart" in Telegram sends a bare /start after the bot was unblocked.
create function public.resume_telegram_chat(p_chat_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.telegram_recipients set unreachable_at = null where chat_id = p_chat_id;
  return found;
end;
$$;

revoke execute on function public.link_telegram_chat(bigint, text) from public, anon, authenticated;
revoke execute on function public.stop_telegram_chat(bigint) from public, anon, authenticated;
revoke execute on function public.resume_telegram_chat(bigint) from public, anon, authenticated;
grant execute on function public.link_telegram_chat(bigint, text) to service_role;
grant execute on function public.stop_telegram_chat(bigint) to service_role;
grant execute on function public.resume_telegram_chat(bigint) to service_role;

-- ── 8. RPCs of the settings page (authenticated) ────────────────────────────

create function public.create_telegram_link_code(p_app_url text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := auth.jwt() ->> 'email';
  v_code text;
begin
  if v_email is null or not public.is_allowed_user() then
    raise exception 'Not authorized';
  end if;
  if (
    select count(*) from public.telegram_link_codes c
    where c.owner_email = v_email and c.created_at > now() - interval '1 hour'
  ) >= 10 then
    raise exception 'Too many link codes, try again in an hour';
  end if;
  delete from public.telegram_link_codes where created_at < now() - interval '1 day';
  -- Only the newest code of a user works.
  update public.telegram_link_codes set expires_at = now()
  where owner_email = v_email and used_at is null and expires_at > now();

  -- 256 random bits in Telegram's deep-link alphabet (limit: 64 characters).
  v_code := rtrim(
    translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'),
    '='
  );
  insert into public.telegram_link_codes (code_hash, owner_email, expires_at)
  values (encode(extensions.digest(v_code, 'sha256'), 'hex'), v_email, now() + interval '15 minutes');

  -- The address of the app is not in the code (public repo). It is needed to
  -- turn app paths into links, and this call comes from the deployed app.
  if p_app_url ~ '^https://[a-z0-9.-]+$' then
    update public.agent_dispatch_state set app_url = p_app_url where id;
  end if;
  return v_code;
end;
$$;

create function public.unlink_telegram()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  delete from public.telegram_recipients where owner_email = (auth.jwt() ->> 'email');
end;
$$;

create function public.set_notification_kinds(p_kinds text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  update public.telegram_recipients
  set kinds = (select coalesce(array_agg(distinct k order by k), '{}') from unnest(p_kinds) as k)
  where owner_email = (auth.jwt() ->> 'email');
  if not found then raise exception 'Telegram is not linked'; end if;
end;
$$;

create function public.send_test_notification()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient_id bigint;
  v_id text;
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  select r.id into v_recipient_id from public.telegram_recipients r
  where r.owner_email = (auth.jwt() ->> 'email') and r.unreachable_at is null
  for update;
  if not found then raise exception 'Telegram is not linked'; end if;
  if (
    select count(*) from public.notification_deliveries d
    join public.notifications n on n.id = d.notification_id
    where d.recipient_id = v_recipient_id and n.kind = 'test'
      and n.created_at > now() - interval '10 minutes'
  ) >= 5 then
    raise exception 'Too many test messages, try again in 10 minutes';
  end if;
  insert into public.notifications (kind, title, body, url)
  values ('test', 'Тестове повідомлення', 'Сповіщення працюють.', '/settings')
  returning id into v_id;
  insert into public.notification_deliveries (notification_id, recipient_id)
  values (v_id, v_recipient_id);
  perform public.invoke_agent_dispatch();
end;
$$;

-- Asks agent-dispatch to report which secrets it has. The browser cannot see
-- them, and the function is otherwise called only when there is work.
create function public.request_notification_status_check()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  update public.agent_dispatch_state
  set check_requested_at = now()
  where last_invoked_at is null or last_invoked_at <= now() - interval '10 seconds';
  if found then perform public.invoke_agent_dispatch(); end if;
end;
$$;

create function public.notification_overview()
returns table (
  telegram_status text,
  telegram_bot_username text,
  claude_status text,
  check_pending boolean,
  wakeups_pending integer,
  wakeup_reasons jsonb,
  wakeup_blocker text,
  wakeup_next_at timestamptz,
  wakeups_last_day integer,
  wakeup_daily_cap integer,
  wakeup_min_gap_minutes integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  return query
  select
    s.telegram_status, s.telegram_bot_username, s.claude_status,
    coalesce(s.check_requested_at > now() - interval '1 minute', false),
    q.pending_count, q.pending_reasons, q.blocker, q.next_at,
    (
      select count(*)::integer from public.agent_wakeups w
      where w.may_have_started and w.created_at > now() - interval '1 day'
    ),
    s.daily_cap, s.min_gap_minutes
  from public.agent_dispatch_state s
  cross join public.agent_wakeup_queue_state() q;
end;
$$;

revoke execute on function public.create_telegram_link_code(text) from public, anon;
revoke execute on function public.unlink_telegram() from public, anon;
revoke execute on function public.set_notification_kinds(text[]) from public, anon;
revoke execute on function public.send_test_notification() from public, anon;
revoke execute on function public.request_notification_status_check() from public, anon;
revoke execute on function public.notification_overview() from public, anon;
grant execute on function public.create_telegram_link_code(text) to authenticated;
grant execute on function public.unlink_telegram() to authenticated;
grant execute on function public.set_notification_kinds(text[]) to authenticated;
grant execute on function public.send_test_notification() to authenticated;
grant execute on function public.request_notification_status_check() to authenticated;
grant execute on function public.notification_overview() to authenticated;

-- ── 9. Schedule ─────────────────────────────────────────────────────────────
-- Uses the two Vault secrets of the import worker: project_url and
-- receipt_import_cron_token. Without them the tick does nothing.
select cron.schedule(
  'agent-dispatch',
  '30 seconds',
  'select public.run_agent_dispatch_tick()'
);
