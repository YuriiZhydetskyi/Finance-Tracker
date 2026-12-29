-- Claude, not the paid API, reads the receipts that arrive by themselves (ADR-0036).
--
-- Documents from Gmail and from a Google Drive folder are stored and wait in
-- 'awaiting_agent'. That status never has a PGMQ message, so the API worker
-- cannot pick such a file up. Claude submits its JSON through the manual_json
-- path of ADR-0024, which validates it and calls no provider.

-- ── Import files: the waiting status, who submitted, where the file came from ─
alter table public.receipt_import_files
  drop constraint receipt_import_files_status_check;

alter table public.receipt_import_files
  add constraint receipt_import_files_status_check check (
    status in (
      'uploading', 'awaiting_agent', 'queued', 'processing', 'saved', 'needs_review',
      'duplicate', 'upload_failed', 'discarded'
    )
  );

alter table public.receipt_import_files
  add column agent_submitted_at timestamptz;

comment on column public.receipt_import_files.agent_submitted_at is
  'When Claude submitted manual_json for the current pass through the queue. Cleared when a person takes the file over (own JSON, retry, paid API).';

create index idx_receipt_import_files_awaiting_agent
  on public.receipt_import_files (created_at, id)
  where status = 'awaiting_agent';

-- 'agent' is the default for existing connections too: automatic documents must
-- not reach the paid API unless the owner asks for it.
alter table public.email_import_sources
  add column recognition_mode text not null default 'agent'
    check (recognition_mode in ('agent', 'automatic'));

grant select (recognition_mode) on public.email_import_sources to authenticated;

-- ── Drive files ─────────────────────────────────────────────────────────────
-- One log for both folders, separate from email_import_messages: a Drive file
-- has no sender, subject or message id, but it has a revision, because its
-- content can change under the same id.
create table public.drive_import_files (
  id                 text primary key check (length(id) = 26),
  source_id          text not null references public.email_import_sources(id) on delete cascade,
  folder             text not null check (folder in ('receipts', 'products')),
  provider_file_id   text not null check (provider_file_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  revision           text not null check (length(revision) between 1 and 128),
  original_filename  text not null check (length(original_filename) <= 255),
  file_created_at    timestamptz,
  byte_size          bigint not null check (byte_size >= 0),
  content_sha256     text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  status             text not null check (status in ('imported', 'skipped')),
  reason             text check (reason is null or length(reason) <= 500),
  batch_id           text references public.receipt_import_batches(id) on delete set null,
  created_at         timestamptz not null default now(),
  unique (source_id, folder, provider_file_id, revision)
);

create index idx_drive_import_files_source_created
  on public.drive_import_files (source_id, created_at desc);
create index idx_drive_import_files_batch
  on public.drive_import_files (batch_id)
  where batch_id is not null;

create table public.packaging_inbox_files (
  id                   text primary key check (length(id) = 26),
  source_id            text references public.email_import_sources(id) on delete set null,
  provider_file_id     text not null,
  original_filename    text not null check (length(original_filename) <= 255),
  mime_type            text not null check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  ),
  byte_size            bigint not null check (byte_size > 0),
  content_sha256       text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  storage_bucket       text not null default 'packaging',
  storage_path         text not null unique,
  status               text not null default 'new' check (status in ('new', 'processed', 'ignored')),
  note                 text check (note is null or length(note) <= 2000),
  packaged_product_id  text references public.packaged_products(id) on delete set null,
  file_created_at      timestamptz,
  created_at           timestamptz not null default now(),
  processed_at         timestamptz,
  unique (source_id, provider_file_id)
);

comment on column public.packaging_inbox_files.file_created_at is
  'Created time in Drive. Photos of one product are neighbours in this order, not in the order of arrival.';

create index idx_packaging_inbox_files_new
  on public.packaging_inbox_files (file_created_at, original_filename, id)
  where status = 'new';
create index idx_packaging_inbox_files_packaged_product
  on public.packaging_inbox_files (packaged_product_id)
  where packaged_product_id is not null;

alter table public.receipt_import_files
  add column email_message_id text references public.email_import_messages(id) on delete set null,
  add column drive_file_id text references public.drive_import_files(id) on delete set null,
  add constraint receipt_import_files_single_origin check (
    email_message_id is null or drive_file_id is null
  );

create index idx_receipt_import_files_email_message
  on public.receipt_import_files (email_message_id)
  where email_message_id is not null;
create index idx_receipt_import_files_drive_file
  on public.receipt_import_files (drive_file_id)
  where drive_file_id is not null;

alter table public.drive_import_files enable row level security;
alter table public.packaging_inbox_files enable row level security;

create policy "owner_read_drive_import_files"
  on public.drive_import_files for select to authenticated
  using (
    (select public.is_allowed_user())
    and exists (
      select 1 from public.email_import_sources s
      where s.id = source_id and s.owner_email = (select auth.jwt() ->> 'email')
    )
  );

create policy "allowlist_read_packaging_inbox_files"
  on public.packaging_inbox_files for select to authenticated
  using ((select public.is_allowed_user()));

revoke all on public.drive_import_files from public, anon, authenticated;
revoke all on public.packaging_inbox_files from public, anon, authenticated;
grant select on public.drive_import_files to authenticated;
grant select on public.packaging_inbox_files to authenticated;
grant select, insert, update on public.drive_import_files to service_role;
grant select, insert, update on public.packaging_inbox_files to service_role;

-- ── Batch status and discard: a waiting file is unfinished work ──────────────
create or replace function public.refresh_receipt_import_batch_status(p_batch_id text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_has_uploading boolean;
  v_has_processing boolean;
  v_has_exceptions boolean;
begin
  select
    coalesce(bool_or(status = 'uploading'), false),
    coalesce(bool_or(status in ('awaiting_agent', 'queued', 'processing')), false),
    coalesce(bool_or(status in ('needs_review', 'duplicate', 'upload_failed')), false)
  into v_has_uploading, v_has_processing, v_has_exceptions
  from public.receipt_import_files
  where batch_id = p_batch_id;

  update public.receipt_import_batches
  set status = case
        when v_has_uploading then 'uploading'
        when v_has_processing then 'processing'
        when v_has_exceptions then 'completed_with_exceptions'
        else 'completed'
      end,
      completed_at = case
        when not v_has_uploading and not v_has_processing then coalesce(completed_at, now())
        else null
      end
  where id = p_batch_id;
end;
$$;

create or replace function public.discard_receipt_import_file(p_file_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  update public.receipt_import_files
  set status = 'discarded', processed_at = now()
  where id = p_file_id
    and status in ('awaiting_agent', 'needs_review', 'upload_failed', 'duplicate');
  if not found then raise exception 'Import file cannot be discarded'; end if;
end;
$$;

-- ── Submitting JSON: one implementation for the person and for Claude ────────
create function public.enqueue_manual_receipt_json(
  p_file_id text,
  p_manual_json jsonb,
  p_accepted_statuses text[],
  p_agent_submitted_at timestamptz
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_manual_json is null
     or jsonb_typeof(p_manual_json) is distinct from 'object'
     or octet_length(p_manual_json::text) > 1048576 then
    raise exception 'Manual JSON must be an object no larger than 1 MiB';
  end if;
  if jsonb_typeof(p_manual_json -> 'items') is distinct from 'array' then
    raise exception 'Manual JSON must contain an items array';
  end if;
  if jsonb_array_length(p_manual_json -> 'items') < 1
     or jsonb_array_length(p_manual_json -> 'items') > 500 then
    raise exception 'Manual JSON must contain between 1 and 500 items';
  end if;

  update public.receipt_import_files as f
  set status = 'queued',
      attempts = 0,
      document_kind = null,
      exception_kind = null,
      error_message = null,
      duplicate_receipt_id = null,
      force_receipt = false,
      skip_duplicate_check = false,
      processed_at = null,
      manual_json = p_manual_json,
      agent_submitted_at = p_agent_submitted_at
  where f.id = p_file_id
    and f.status = any (p_accepted_statuses)
    and f.storage_path is not null
    and exists (
      select 1
      from storage.objects o
      where o.bucket_id = 'receipts'
        and o.name = f.storage_path
    );

  if not found then
    raise exception 'Import file cannot accept manual JSON';
  end if;

  perform pgmq.send('receipt_imports', jsonb_build_object('import_file_id', p_file_id));
end;
$$;

create or replace function public.submit_receipt_import_json(
  p_file_id text,
  p_manual_json jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'email') is null or not public.is_allowed_user() then
    raise exception 'Not authorized';
  end if;
  perform public.enqueue_manual_receipt_json(
    p_file_id, p_manual_json, array['needs_review'], null
  );
end;
$$;

create function public.submit_agent_receipt_json(p_file_id text, p_manual_json jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_file public.receipt_import_files%rowtype;
begin
  select f.* into v_file
  from public.receipt_import_files f
  where f.id = p_file_id
  for update;

  -- In review, Claude may correct only its own kind of work: a document that came
  -- by itself, or one it has submitted before, whose reading failed. Whether
  -- something is a duplicate or a receipt at all is the owner's decision.
  if v_file.status = 'needs_review' then
    if v_file.email_message_id is null and v_file.drive_file_id is null
       and v_file.agent_submitted_at is null then
      raise exception 'This file was uploaded by a person; the agent cannot submit JSON for it';
    end if;
    if v_file.exception_kind is null
       or v_file.exception_kind not in ('validation', 'save_failed', 'parse_failed') then
      raise exception 'This file waits for a decision of the owner (%); the agent cannot submit JSON for it',
        coalesce(v_file.exception_kind, 'unknown');
    end if;
  end if;

  perform public.enqueue_manual_receipt_json(
    p_file_id, p_manual_json, array['awaiting_agent', 'needs_review'], now()
  );
end;
$$;

create function public.reject_agent_receipt_file(
  p_file_id text,
  p_document_kind text,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_document_kind is null or p_document_kind not in ('not_receipt', 'uncertain') then
    raise exception 'Document kind must be not_receipt or uncertain';
  end if;
  update public.receipt_import_files
  set status = 'needs_review',
      document_kind = p_document_kind,
      exception_kind = p_document_kind,
      error_message = left(
        coalesce(nullif(btrim(p_message), ''), 'Claude не розпізнав у цьому документі чек.'),
        4000
      ),
      processed_at = now()
  where id = p_file_id and status = 'awaiting_agent';
  if not found then raise exception 'Import file is not waiting for the agent'; end if;
end;
$$;

create function public.list_agent_receipt_files(p_limit integer default 50)
returns table (
  file_id text,
  source_kind text,
  original_filename text,
  mime_type text,
  storage_path text,
  received_at timestamptz,
  sender text,
  subject text,
  paid_by text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    f.id,
    case when f.drive_file_id is null then 'email' else 'drive' end,
    f.original_filename,
    f.mime_type,
    f.storage_path,
    coalesce(m.received_at, d.file_created_at),
    m.sender,
    m.subject,
    b.paid_by,
    f.created_at
  from public.receipt_import_files f
  join public.receipt_import_batches b on b.id = f.batch_id
  left join public.email_import_messages m on m.id = f.email_message_id
  left join public.drive_import_files d on d.id = f.drive_file_id
  where f.status = 'awaiting_agent'
  order by f.created_at, f.id
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

-- ── What the owner can decide in the browser ────────────────────────────────
create function public.recognize_import_file_automatically(p_file_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  update public.receipt_import_files
  set status = 'queued', attempts = 0, error_message = null,
      manual_json = null, agent_submitted_at = null
  where id = p_file_id and status = 'awaiting_agent';
  if not found then raise exception 'Import file is not waiting for the agent'; end if;
  perform pgmq.send('receipt_imports', jsonb_build_object('import_file_id', p_file_id));
end;
$$;

create function public.set_email_import_recognition_mode(p_id text, p_recognition_mode text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  if p_recognition_mode is null or p_recognition_mode not in ('agent', 'automatic') then
    raise exception 'Invalid recognition mode';
  end if;
  update public.email_import_sources
  set recognition_mode = p_recognition_mode
  where id = p_id
    and owner_email = (auth.jwt() ->> 'email')
    and revoked_at is null;
  if not found then raise exception 'Email import source not found'; end if;
end;
$$;

-- «Це інший чек — зберегти» answers a question about saving, not about reading.
-- Dropping manual_json there would send a receipt Claude has already read to the
-- paid API, and would leave a pasted-JSON import with nothing to process.
create or replace function public.requeue_receipt_import_file(
  p_file_id text,
  p_force_receipt boolean default false,
  p_skip_duplicate_check boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_user() then raise exception 'Not authorized'; end if;
  update public.receipt_import_files
  set status = 'queued', attempts = 0, document_kind = null,
      exception_kind = null, error_message = null, force_receipt = p_force_receipt,
      skip_duplicate_check = p_skip_duplicate_check,
      processed_at = null,
      manual_json = case
        when p_skip_duplicate_check and exception_kind = 'possible_duplicate' then manual_json
      end,
      agent_submitted_at = null
  where id = p_file_id
    and status = 'needs_review';
  if not found then raise exception 'Import file cannot be requeued'; end if;
  perform pgmq.send('receipt_imports', jsonb_build_object('import_file_id', p_file_id));
end;
$$;

-- ── Ingest: authentication, limits, registration ────────────────────────────
-- Storage a source added in the last 24 hours, in both buckets.
create function public.email_import_source_bytes_last_day(p_source_id text)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select (
    coalesce((
      select sum(f.original_size_bytes)
      from public.receipt_import_files f
      join public.receipt_import_batches b on b.id = f.batch_id
      where b.email_source_id = p_source_id
        and f.storage_path is not null
        and f.created_at > now() - interval '1 day'
    ), 0)
    + coalesce((
      select sum(p.byte_size)
      from public.packaging_inbox_files p
      where p.source_id = p_source_id and p.created_at > now() - interval '1 day'
    ), 0)
  )::bigint;
$$;

-- Everything the token of a source keeps in Storage, whatever became of the rows:
-- counted by objects, so files the owner removed free their space, and objects
-- left behind by a lost answer still count.
create function public.email_import_source_bytes_stored(p_source_id text)
returns bigint
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  return (
    select coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint
    from public.email_import_sources s
    join storage.objects o
      on (
        o.bucket_id = 'receipts'
        and (
          starts_with(o.name, s.owner_email || '/email/' || s.id || '/')
          or starts_with(o.name, s.owner_email || '/drive/' || s.id || '/')
        )
      )
      or (o.bucket_id = 'packaging' and starts_with(o.name, 'inbox/' || s.id || '/'))
    where s.id = p_source_id
  );
end;
$$;

-- The result gains columns, which CREATE OR REPLACE cannot do. Every old column
-- keeps its name, so the previously deployed Edge Function keeps working.
drop function public.authenticate_email_import_source(text);

create function public.authenticate_email_import_source(p_token_hash text)
returns table (
  id text,
  owner_email text,
  paid_by text,
  allowed_sender_domains text[],
  import_after timestamptz,
  messages_last_day integer,
  drive_receipts_last_day integer,
  drive_products_last_day integer,
  bytes_last_day bigint,
  bytes_stored bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with source as (
    update public.email_import_sources s
    set last_used_at = now()
    where s.token_hash = p_token_hash and s.revoked_at is null
    returning s.id, s.owner_email, s.paid_by, s.allowed_sender_domains, s.import_after
  )
  select
    source.id, source.owner_email, source.paid_by, source.allowed_sender_domains,
    source.import_after,
    (
      select count(*)::integer from public.email_import_messages m
      where m.source_id = source.id and m.status = 'imported'
        and m.created_at > now() - interval '1 day'
    ),
    drive.receipts, drive.products,
    public.email_import_source_bytes_last_day(source.id),
    public.email_import_source_bytes_stored(source.id)
  from source
  cross join lateral (
    select
      (count(*) filter (where d.folder = 'receipts'))::integer as receipts,
      (count(*) filter (where d.folder = 'products'))::integer as products
    from public.drive_import_files d
    where d.source_id = source.id and d.status = 'imported'
      and d.created_at > now() - interval '1 day'
  ) as drive;
end;
$$;

-- Both register functions call this after locking the source row, so the count
-- and the insert cannot interleave with another request of the same token.
-- Skipped documents store nothing but a log row, so they have their own, higher
-- limit: a folder of unsuitable files must not block today's receipt.
create function public.assert_email_import_limits(
  p_source_id text,
  p_skipped boolean,
  p_last_day bigint,
  p_new_bytes bigint
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_skipped then
    if p_last_day >= 1000 then
      raise exception 'Email import rate limit exceeded: 1000 skipped documents a day';
    end if;
    return;
  end if;
  if p_last_day >= 100 then
    raise exception 'Email import rate limit exceeded: 100 documents a day';
  end if;
  if public.email_import_source_bytes_last_day(p_source_id) + p_new_bytes > 314572800 then
    raise exception 'Email import rate limit exceeded: 300 MiB a day';
  end if;
  -- The new objects are in Storage already.
  if public.email_import_source_bytes_stored(p_source_id) > 524288000 then
    raise exception 'Email import rate limit exceeded: 500 MiB stored for this connection in total';
  end if;
end;
$$;

create function public.ensure_email_import_batch(p_source_id text, p_batch_id text)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_batch_id text;
begin
  select b.id into v_batch_id
  from public.receipt_import_batches b
  where b.email_source_id = p_source_id
    and (b.created_at at time zone 'Europe/Berlin')::date
      = (now() at time zone 'Europe/Berlin')::date
  order by b.created_at desc
  limit 1;
  if v_batch_id is not null then return v_batch_id; end if;

  if p_batch_id is null or length(p_batch_id) <> 26 then
    raise exception 'Invalid batch id';
  end if;
  insert into public.receipt_import_batches (id, uploaded_by, paid_by, email_source_id)
  select p_batch_id, s.owner_email, s.paid_by, s.id
  from public.email_import_sources s
  where s.id = p_source_id;
  return p_batch_id;
end;
$$;

-- Stores one document of a source as an import file. Returns 'duplicate' when
-- its content is already known, otherwise 'queued'. A file that waits for Claude
-- is reported as 'queued' too: the ingest function deletes the Storage object of
-- every file not reported so, and the version deployed before this migration
-- must not delete a waiting document.
create function public.add_email_import_file(
  p_source_id text,
  p_batch_id text,
  p_file jsonb,
  p_path_prefix text,
  p_mime_types text[],
  p_email_message_id text,
  p_drive_file_id text
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_file_id text := p_file ->> 'id';
  v_hash text := lower(p_file ->> 'content_sha256');
  v_mime_type text := p_file ->> 'mime_type';
  v_path text := p_file ->> 'storage_path';
  v_filename text := left(coalesce(p_file ->> 'original_filename', 'document'), 255);
  v_bytes bigint := (p_file ->> 'original_size_bytes')::bigint;
  v_mode text;
  v_existing_id text;
begin
  if v_file_id is null or length(v_file_id) <> 26
     or v_hash is null or v_hash !~ '^[0-9a-f]{64}$'
     or v_mime_type is null or not v_mime_type = any (p_mime_types)
     or v_path is null or left(v_path, length(p_path_prefix)) <> p_path_prefix then
    raise exception 'Invalid email import file descriptor';
  end if;

  select f.id into v_existing_id
  from public.receipt_import_files f
  where f.content_sha256 = v_hash
    and f.duplicate_of_file_id is null
    and f.status not in ('discarded', 'upload_failed')
  limit 1;

  if v_existing_id is not null then
    insert into public.receipt_import_files (
      id, batch_id, original_filename, mime_type, original_size_bytes, content_sha256,
      status, duplicate_of_file_id, email_message_id, drive_file_id
    ) values (
      v_file_id, p_batch_id, v_filename, v_mime_type, v_bytes, v_hash,
      'duplicate', v_existing_id, p_email_message_id, p_drive_file_id
    );
    return 'duplicate';
  end if;

  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'receipts' and o.name = v_path
  ) then
    raise exception 'Uploaded Storage object not found';
  end if;

  select s.recognition_mode into v_mode
  from public.email_import_sources s
  where s.id = p_source_id;

  insert into public.receipt_import_files (
    id, batch_id, original_filename, mime_type, original_size_bytes, content_sha256,
    storage_path, status, email_message_id, drive_file_id
  ) values (
    v_file_id, p_batch_id, v_filename, v_mime_type, v_bytes, v_hash,
    v_path, case when v_mode = 'automatic' then 'queued' else 'awaiting_agent' end,
    p_email_message_id, p_drive_file_id
  );
  if v_mode = 'automatic' then
    perform pgmq.send('receipt_imports', jsonb_build_object('import_file_id', v_file_id));
  end if;
  return 'queued';
end;
$$;

create or replace function public.register_email_import_message(
  p_source_id text,
  p_message jsonb,
  p_batch_id text,
  p_files jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.email_import_sources%rowtype;
  v_message_id text := p_message ->> 'id';
  v_batch_id text;
  v_file jsonb;
  v_file_count integer;
  v_results jsonb := '[]'::jsonb;
begin
  select s.* into v_source
  from public.email_import_sources s
  where s.id = p_source_id and s.revoked_at is null
  for update;
  if not found then raise exception 'Email import source unavailable'; end if;

  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) > 3 then
    raise exception 'Invalid email import files';
  end if;
  v_file_count := jsonb_array_length(p_files);

  if exists (
    select 1 from public.email_import_messages m
    where m.source_id = p_source_id
      and m.provider_message_id = p_message ->> 'provider_message_id'
  ) then
    return jsonb_build_object('status', 'known', 'files', '[]'::jsonb);
  end if;

  perform public.assert_email_import_limits(
    p_source_id,
    v_file_count = 0,
    (
      select count(*) from public.email_import_messages m
      where m.source_id = p_source_id
        and m.status = case when v_file_count > 0 then 'imported' else 'skipped' end
        and m.created_at > now() - interval '1 day'
    ),
    (
      select coalesce(sum((f ->> 'original_size_bytes')::bigint), 0)::bigint
      from jsonb_array_elements(p_files) as f
    )
  );

  if v_file_count > 0 then
    v_batch_id := public.ensure_email_import_batch(p_source_id, p_batch_id);
  end if;

  insert into public.email_import_messages (
    id, source_id, provider_message_id, received_at, sender, subject,
    status, reason, batch_id, file_count
  ) values (
    v_message_id, p_source_id, p_message ->> 'provider_message_id',
    nullif(p_message ->> 'received_at', '')::timestamptz,
    left(nullif(p_message ->> 'sender', ''), 320),
    left(nullif(p_message ->> 'subject', ''), 300),
    case when v_file_count > 0 then 'imported' else 'skipped' end,
    left(nullif(p_message ->> 'reason', ''), 500),
    v_batch_id, v_file_count
  );

  for v_file in select value from jsonb_array_elements(p_files)
  loop
    v_results := v_results || jsonb_build_object(
      'id', v_file ->> 'id',
      'status', public.add_email_import_file(
        p_source_id, v_batch_id, v_file,
        v_source.owner_email || '/email/' || p_source_id || '/',
        array['application/pdf', 'text/plain'],
        v_message_id, null
      )
    );
  end loop;

  return jsonb_build_object('status', 'registered', 'batch_id', v_batch_id, 'files', v_results);
end;
$$;

-- Registers one Drive file of either folder. The answer's "stored" says whether
-- the uploaded Storage object now belongs to a row; if not, the caller removes it.
create function public.register_drive_import_file(
  p_source_id text,
  p_folder text,
  p_file jsonb,
  p_batch_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.email_import_sources%rowtype;
  v_log_id text := p_file ->> 'log_id';
  v_file_id text := p_file ->> 'id';
  v_provider_file_id text := p_file ->> 'provider_file_id';
  v_revision text := p_file ->> 'revision';
  v_filename text := left(coalesce(nullif(p_file ->> 'original_filename', ''), 'document'), 255);
  v_mime_type text := p_file ->> 'mime_type';
  v_bytes bigint := (p_file ->> 'original_size_bytes')::bigint;
  v_hash text := lower(p_file ->> 'content_sha256');
  v_path text := p_file ->> 'storage_path';
  v_reason text := left(nullif(p_file ->> 'reason', ''), 500);
  v_file_created_at timestamptz := nullif(p_file ->> 'file_created_at', '')::timestamptz;
  v_extension text;
  v_batch_id text;
  v_stored boolean := false;
begin
  select s.* into v_source
  from public.email_import_sources s
  where s.id = p_source_id and s.revoked_at is null
  for update;
  if not found then raise exception 'Email import source unavailable'; end if;
  if p_folder is null or p_folder not in ('receipts', 'products') then
    raise exception 'Invalid Drive folder';
  end if;

  if exists (
    select 1 from public.drive_import_files d
    where d.source_id = p_source_id and d.folder = p_folder
      and d.provider_file_id = v_provider_file_id and d.revision = v_revision
  ) then
    return jsonb_build_object('status', 'known', 'stored', false);
  end if;

  -- The same bytes under a new revision (the file changed while it was being
  -- read, or it was saved again) are not a new document.
  update public.drive_import_files d
  set revision = v_revision
  where d.id = (
    select previous.id from public.drive_import_files previous
    where previous.source_id = p_source_id and previous.folder = p_folder
      and previous.provider_file_id = v_provider_file_id
      and previous.content_sha256 = v_hash
      and previous.status = 'imported'
    order by previous.created_at desc
    limit 1
  );
  if found then return jsonb_build_object('status', 'known', 'stored', false); end if;

  if v_reason is null and p_folder = 'products' and exists (
    select 1 from public.packaging_inbox_files p
    where p.source_id = p_source_id and p.content_sha256 = v_hash and p.status <> 'ignored'
  ) then
    v_reason := 'duplicate_content';
  end if;

  perform public.assert_email_import_limits(
    p_source_id,
    v_reason is not null,
    (
      select count(*) from public.drive_import_files d
      where d.source_id = p_source_id and d.folder = p_folder
        and d.status = case when v_reason is null then 'imported' else 'skipped' end
        and d.created_at > now() - interval '1 day'
    ),
    v_bytes
  );

  if v_reason is null and p_folder = 'receipts' then
    v_batch_id := public.ensure_email_import_batch(p_source_id, p_batch_id);
  end if;

  insert into public.drive_import_files (
    id, source_id, folder, provider_file_id, revision, original_filename, file_created_at,
    byte_size, content_sha256, status, reason, batch_id
  ) values (
    v_log_id, p_source_id, p_folder, v_provider_file_id, v_revision, v_filename,
    v_file_created_at, v_bytes, v_hash,
    case when v_reason is null then 'imported' else 'skipped' end, v_reason, v_batch_id
  );
  if v_reason is not null then
    return jsonb_build_object('status', 'registered', 'stored', false, 'reason', v_reason);
  end if;

  if p_folder = 'receipts' then
    -- An older version of this file that nobody has read yet would only make
    -- Claude read one receipt twice. Nothing is deleted, only marked.
    update public.receipt_import_files f
    set status = 'discarded', processed_at = now(),
        error_message = 'У Google Drive з’явилася новіша версія цього файла.'
    from public.drive_import_files d
    where f.drive_file_id = d.id and f.status = 'awaiting_agent'
      and d.source_id = p_source_id and d.folder = p_folder
      and d.provider_file_id = v_provider_file_id and d.id <> v_log_id;

    v_stored := public.add_email_import_file(
      p_source_id, v_batch_id, p_file,
      v_source.owner_email || '/drive/' || p_source_id || '/',
      array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
      null, v_log_id
    ) = 'queued';
  else
    v_extension := case v_mime_type
      when 'image/jpeg' then 'jpg'
      when 'image/png' then 'png'
      when 'image/webp' then 'webp'
      when 'application/pdf' then 'pdf'
    end;
    if v_path is distinct from
       'inbox/' || p_source_id || '/' || v_file_id || '.' || v_extension then
      raise exception 'Invalid packaging inbox file descriptor';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'packaging' and o.name = v_path
    ) then
      raise exception 'Uploaded Storage object not found';
    end if;
    -- The Drive id is unique per source and must name the current version, so
    -- the row of the older version gives it up and stays as history.
    update public.packaging_inbox_files p
    set provider_file_id = p.provider_file_id || '@' || p.id,
        status = case when p.status = 'new' then 'ignored' else p.status end,
        note = case
          when p.status = 'new' then 'У Google Drive з’явилася новіша версія цього файла.'
          else p.note
        end,
        processed_at = coalesce(p.processed_at, now())
    where p.source_id = p_source_id and p.provider_file_id = v_provider_file_id;

    insert into public.packaging_inbox_files (
      id, source_id, provider_file_id, original_filename, mime_type, byte_size,
      content_sha256, storage_path, file_created_at
    ) values (
      v_file_id, p_source_id, v_provider_file_id, v_filename, v_mime_type, v_bytes,
      v_hash, v_path, v_file_created_at
    );
    v_stored := true;
  end if;

  return jsonb_build_object('status', 'registered', 'stored', v_stored, 'batch_id', v_batch_id);
end;
$$;

-- ── Order metadata of file-backed imports ───────────────────────────────────
-- An Amazon order read from its confirmation email now has a stored document, so
-- it goes through finalize_receipt_import, which knew no order ids. Without them
-- the shipping email of the same order would be saved as a second expense.
-- The body is derived, not copied, as in 20260908162225 and 20261027120400.
do $$
declare
  v_function regprocedure :=
    'public.finalize_receipt_import(text,bigint,jsonb,jsonb,jsonb)'::regprocedure;
  v_definition text := replace(pg_get_functiondef(v_function), E'\r\n', E'\n');
  v_patch text[];
  v_patches text[][] := array[
    array[
      E'  v_exact_duplicate_id text;\n',
      E'  v_exact_duplicate_id text;\n  v_merchant_order_id text := nullif(p_receipt ->> ''merchant_order_id'', '''');\n'
    ],
    array[
      E'  if not v_file.skip_duplicate_check then\n    if v_receipt_time is not null then\n',
      E'  if not v_file.skip_duplicate_check then\n'
      '    if v_merchant_order_id is not null then\n'
      '      perform pg_advisory_xact_lock(\n'
      '        hashtextextended((p_receipt ->> ''store'') || ''|'' || v_merchant_order_id, 0)\n'
      '      );\n'
      '      select r.id into v_exact_duplicate_id\n'
      '      from public.receipts r\n'
      '      where r.store = p_receipt ->> ''store''\n'
      '        and r.merchant_order_id = v_merchant_order_id\n'
      '      limit 1;\n'
      '    end if;\n\n'
      '    if v_exact_duplicate_id is null and v_receipt_time is not null then\n'
    ],
    -- Two different order ids are two orders, however alike they look.
    array[
      E'        and r.total_orig = v_receipt_total\n',
      E'        and r.total_orig = v_receipt_total\n'
      '        and (v_merchant_order_id is null or r.merchant_order_id is null)\n'
    ],
    array[
      E'        and abs(r.total_orig - v_receipt_total) <= 0.01\n',
      E'        and abs(r.total_orig - v_receipt_total) <= 0.01\n'
      '        and (v_merchant_order_id is null or r.merchant_order_id is null)\n'
    ],
    array[
      E'    total_eur, paid_by, photo_url, photo_path, source, raw_ocr_json, note\n',
      E'    total_eur, paid_by, photo_url, photo_path, merchant_order_id, source, raw_ocr_json, note\n'
    ],
    array[
      E'v_file.storage_path,\n    ''photo'',',
      E'v_file.storage_path,\n    v_merchant_order_id, ''photo'','
    ],
    array[
      E'      wasted_qty, discount_orig\n    ) values (\n',
      E'      wasted_qty, discount_orig, product_url, product_image_url\n    ) values (\n'
    ],
    array[
      E'      0, (v_item ->> ''discount_orig'')::numeric\n    ) returning',
      E'      0, (v_item ->> ''discount_orig'')::numeric,\n'
      '      nullif(v_item ->> ''product_url'', ''''), nullif(v_item ->> ''product_image_url'', '''')\n'
      '    ) returning'
    ]
  ];
begin
  foreach v_patch slice 1 in array v_patches loop
    if array_length(string_to_array(v_definition, v_patch[1]), 1) <> 2 then
      raise exception 'Expected exactly one place in finalize_receipt_import: %', v_patch[1];
    end if;
    v_definition := replace(v_definition, v_patch[1], v_patch[2]);
  end loop;
  execute v_definition;
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function public.enqueue_manual_receipt_json(text, jsonb, text[], timestamptz)
  from public, anon, authenticated, service_role;
revoke execute on function public.email_import_source_bytes_last_day(text)
  from public, anon, authenticated, service_role;
revoke execute on function public.email_import_source_bytes_stored(text)
  from public, anon, authenticated, service_role;
revoke execute on function public.assert_email_import_limits(text, boolean, bigint, bigint)
  from public, anon, authenticated, service_role;
revoke execute on function public.ensure_email_import_batch(text, text)
  from public, anon, authenticated, service_role;
revoke execute on function public.add_email_import_file(text, text, jsonb, text, text[], text, text)
  from public, anon, authenticated, service_role;

revoke execute on function public.submit_agent_receipt_json(text, jsonb)
  from public, anon, authenticated;
revoke execute on function public.reject_agent_receipt_file(text, text, text)
  from public, anon, authenticated;
revoke execute on function public.list_agent_receipt_files(integer)
  from public, anon, authenticated;
revoke execute on function public.authenticate_email_import_source(text)
  from public, anon, authenticated;
revoke execute on function public.register_drive_import_file(text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.submit_agent_receipt_json(text, jsonb) to service_role;
grant execute on function public.reject_agent_receipt_file(text, text, text) to service_role;
grant execute on function public.list_agent_receipt_files(integer) to service_role;
grant execute on function public.authenticate_email_import_source(text) to service_role;
grant execute on function public.register_drive_import_file(text, text, jsonb, text)
  to service_role;

revoke execute on function public.recognize_import_file_automatically(text) from public, anon;
revoke execute on function public.set_email_import_recognition_mode(text, text) from public, anon;
grant execute on function public.recognize_import_file_automatically(text) to authenticated;
grant execute on function public.set_email_import_recognition_mode(text, text) to authenticated;
