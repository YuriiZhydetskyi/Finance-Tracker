import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ULID,
  applyCanonicalStoresMigrations,
  asUser,
  createPreDeployDatabase,
  migrationText,
  scalar,
} from './lib/pglite-app-schema.mjs';

const OWNER = 'owner@example.com';
const PARTNER = 'partner@example.com';
const STRANGER = 'stranger@example.com';
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

const database = await createPreDeployDatabase();
const { db } = database;
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = (sql, params = []) => scalar(db, sql, params);

async function expectFailure(promise, expected) {
  await assert.rejects(promise, (error) => {
    assert.match(String(error.message), expected);
    return true;
  });
}

const tick = () => one('select public.run_agent_dispatch_tick()');
const begin = (telegram = true, claude = true) =>
  one('select public.begin_agent_dispatch($1, $2)', [telegram, claude]);
const claimWakeup = () => one('select public.claim_agent_wakeup()');
const claimDelivery = () => one('select public.claim_notification_delivery()');
const wake = (reason, key = null) =>
  db.query('select public.request_agent_wakeup($1, $2)', [reason, key]);
const notify = (kind, title, body, url = null, key = null) =>
  one('select public.enqueue_notification($1, $2, $3, $4, $5)', [kind, title, body, url, key]);
const finishWakeup = (id, outcome, http = null, url = null, error = null, retryAfter = null) =>
  db.query('select public.complete_agent_wakeup($1, $2, $3, $4, $5, $6)', [
    id,
    outcome,
    http,
    url,
    error,
    retryAfter,
  ]);
const finishDelivery = (claim, outcome, error = null, retryAfter = null) =>
  db.query('select public.complete_notification_delivery($1, $2, $3, $4, $5)', [
    claim.delivery_id,
    claim.claim_id,
    outcome,
    error,
    retryAfter,
  ]);
const blocker = () => one('select blocker from public.agent_wakeup_queue_state()');
const pending = () =>
  q(
    'select reason, dedupe_key from public.agent_wakeup_requests where wakeup_id is null order by id',
  );
// Lets time pass for everything that waits, without a clock to mock.
const age = (interval) =>
  db.exec(`
    update public.agent_wakeup_requests set created_at = created_at - interval '${interval}';
    update public.agent_wakeups set created_at = created_at - interval '${interval}';
    update public.agent_dispatch_state set
      last_invoked_at = last_invoked_at - interval '${interval}',
      claude_retry_at = claude_retry_at - interval '${interval}',
      claude_checked_at = claude_checked_at - interval '${interval}',
      telegram_retry_at = telegram_retry_at - interval '${interval}',
      telegram_checked_at = telegram_checked_at - interval '${interval}';
    update public.notification_deliveries set
      next_attempt_at = next_attempt_at - interval '${interval}',
      lease_until = lease_until - interval '${interval}';
  `);
// The same for the files and runs themselves.
const later = async (interval) => {
  await age(interval);
  await db.exec(`
    update public.agent_runs set
      started_at = started_at - interval '${interval}',
      heartbeat_at = heartbeat_at - interval '${interval}',
      finished_at = finished_at - interval '${interval}';
    update public.receipt_import_files set
      created_at = created_at - interval '${interval}',
      agent_submitted_at = agent_submitted_at - interval '${interval}';
    update public.packaging_inbox_files set
      created_at = created_at - interval '${interval}',
      processed_at = processed_at - interval '${interval}';
  `);
};
const resetWakeups = () =>
  db.exec(`
    delete from public.agent_wakeup_requests;
    delete from public.agent_wakeups;
    delete from public.agent_runs;
    update public.agent_dispatch_state set
      claude_status = 'ready', claude_failures = 0, claude_retry_at = null,
      last_invoked_at = null, unanswered_invocations = 0;
  `);

try {
  await applyCanonicalStoresMigrations(database);
  await db.exec(`
    insert into public.app_users values ('${OWNER}'), ('${PARTNER}');
    insert into public.categories (name, group_name) values
      ('Бакалія', 'Продукти'), ('Овочі/фрукти', 'Продукти'), ('Pfand', 'Інше'),
      ('Кафе/ресторани', 'Дозвілля')
    on conflict do nothing;

    -- pgcrypto is not in the shared bootstrap; these two are all we call.
    create function extensions.digest(text, text) returns bytea language sql immutable as $$
      select sha256(convert_to($1, 'UTF8'))
    $$;
    create function extensions.gen_random_bytes(integer) returns bytea language sql as $$
      select substr(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()), 1, $1)
    $$;

    create schema cron;
    create table cron.job (jobname text primary key, schedule text, command text);
    create function cron.schedule(text, text, text) returns bigint language sql as $$
      insert into cron.job values ($1, $2, $3); select 1::bigint
    $$;
    create schema vault;
    create table vault.decrypted_secrets (name text, decrypted_secret text);
    create schema net;
    create table net.calls (id bigserial, url text, headers jsonb, body jsonb);
    create function net.http_post(
      url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds integer default 5000
    ) returns bigint language sql as $$
      insert into net.calls (url, headers, body) values (url, headers, body) returning id
    $$;

    -- Part A, as declared in the shared contract.
    alter table public.receipt_import_files
      add column agent_submitted_at timestamptz,
      -- The shared bootstrap keeps only the columns it needs; the real table has it.
      add column created_at timestamptz not null default now();
    create table public.packaging_inbox_files (
      id text primary key, status text not null default 'new',
      created_at timestamptz not null default now(), processed_at timestamptz
    );
    -- Part B, as declared in the shared contract.
    create table public.agent_runs (
      id text primary key, started_at timestamptz not null default now(),
      heartbeat_at timestamptz not null default now(), finished_at timestamptz,
      trigger text, summary text
    );
    create function public.agent_run_active() returns boolean language sql stable as $$
      select exists (
        select 1 from public.agent_runs
        where finished_at is null and heartbeat_at > now() - interval '30 minutes'
      )
    $$;
    create table public.photo_requests (
      id text primary key, product_id text references public.products(id) on delete cascade,
      status text not null default 'open'
    );
    create table public.product_lookup_log (
      product_id text not null references public.products(id) on delete cascade,
      outcome text not null
    );
  `);
  await db.exec(await migrationText('20261229120000_notifications_and_agent_wakeup.sql'));

  // ── Closed to clients ────────────────────────────────────────────────────
  const openFunctions = await q(`
    select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
           has_function_privilege('authenticated', p.oid, 'execute') as authenticated
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'enqueue_notification', 'request_agent_wakeup', 'receipt_needs_packaging_cards',
      'receipt_submitted_by_agent',      'wake_agent_for_import_file', 'wake_agent_for_packaging_file', 'wake_agent_for_receipt',
      'agent_wakeup_queue_state', 'notification_delivery_due', 'release_agent_wakeup_requests',
      'requeue_agent_leftovers',
      'settle_agent_dispatch', 'invoke_agent_dispatch', 'run_agent_dispatch_tick',
      'begin_agent_dispatch', 'record_telegram_bot', 'claim_notification_delivery',
      'complete_notification_delivery', 'claim_agent_wakeup', 'complete_agent_wakeup',
      'link_telegram_chat', 'stop_telegram_chat', 'resume_telegram_chat')
  `);
  assert.equal(openFunctions.length, 23);
  assert.deepEqual(
    openFunctions.filter((row) => row.anon || row.authenticated),
    [],
  );
  const definersWithoutPath = await q(`
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and p.proconfig is null
  `);
  assert.deepEqual(definersWithoutPath, []);
  // safeupdate, loaded for every PostgREST session on Supabase, rejects these.
  const sources = await q(`
    select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosrc ~ '(agent_|notification|telegram_)'
  `);
  const unguarded = sources.flatMap(({ proname, prosrc }) =>
    prosrc
      .split(';')
      .filter((part) => /\b(update|delete from) public\./.test(part) && !/\bwhere\b/.test(part))
      .map(() => proname),
  );
  assert.deepEqual(unguarded, []);
  for (const table of ['telegram_link_codes', 'notifications', 'notification_deliveries']) {
    await expectFailure(
      asUser(db, OWNER, `select * from public.${table}`),
      /permission denied for table/,
    );
  }
  for (const call of [
    `public.create_telegram_link_code('https://app.example.com')`,
    'public.unlink_telegram()',
    `public.set_notification_kinds('{info}')`,
    'public.send_test_notification()',
    'public.request_notification_status_check()',
    'public.notification_overview()',
  ]) {
    await expectFailure(asUser(db, STRANGER, `select ${call}`), /Not authorized/);
  }

  // ── Nothing is due, so cron calls nothing ────────────────────────────────
  const [job] = await q('select * from cron.job');
  assert.deepEqual(job, {
    jobname: 'agent-dispatch',
    schedule: '30 seconds',
    command: 'select public.run_agent_dispatch_tick()',
  });
  assert.equal(await tick(), false);
  assert.equal(await one('select count(*)::int from net.calls'), 0);

  // ── Monthly cleanup of the two service logs ──────────────────────────────
  await db.exec(await migrationText('20261230100000_log_cleanup.sql'));
  assert.deepEqual(
    await q(`select jobname, schedule from cron.job where jobname <> 'agent-dispatch'
             order by schedule`),
    [
      { jobname: 'job-history-cleanup', schedule: '0 3 1 * *' },
      { jobname: 'job-history-vacuum', schedule: '10 3 1 * *' },
      { jobname: 'http-response-vacuum', schedule: '20 3 1 * *' },
    ],
  );

  // ── Linking: one-time, short-lived, hashed codes ─────────────────────────
  const code = (email, url = 'https://app.example.com') =>
    asUser(db, email, 'select public.create_telegram_link_code($1) as code', [url]).then(
      (result) => result.rows[0].code,
    );
  const link = (chatId, value) =>
    one('select public.link_telegram_chat($1, $2)', [chatId, sha256(value)]);

  const superseded = await code(OWNER);
  const ownerCode = await code(OWNER);
  assert.match(ownerCode, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(
    await one('select count(*)::int from public.telegram_link_codes where code_hash = $1', [
      sha256(ownerCode),
    ]),
    1,
  );
  assert.equal(
    await one(
      `select count(*)::int from public.telegram_link_codes c where c::text like '%' || $1 || '%'`,
      [ownerCode],
    ),
    0,
    'the code itself is not stored',
  );
  assert.equal(
    await one('select app_url from public.agent_dispatch_state'),
    'https://app.example.com',
  );
  await code(PARTNER, 'http://localhost:5173');
  assert.equal(
    await one('select app_url from public.agent_dispatch_state'),
    'https://app.example.com',
    'a local origin does not replace the app address',
  );

  assert.equal(await link(501, superseded), false, 'only the newest code works');
  assert.equal(await link(501, 'guess'), false);
  assert.equal(await link(501, ownerCode), true);
  assert.equal(await link(501, ownerCode), true, 'a repeated update from the same chat is fine');
  assert.equal(await link(777, ownerCode), false, 'another chat cannot reuse the code');

  const expiring = await code(PARTNER);
  await db.exec(`update public.telegram_link_codes set expires_at = now() where used_at is null`);
  assert.equal(await link(502, expiring), false);
  assert.equal(await link(502, await code(PARTNER)), true);
  for (let index = 0; index < 7; index += 1) await code(PARTNER);
  await expectFailure(code(PARTNER), /Too many link codes/);
  await db.exec('delete from public.telegram_link_codes');

  // A chat belongs to one user at a time.
  assert.equal(await link(501, await code(PARTNER)), true);
  assert.deepEqual(await q('select owner_email, chat_id::int from public.telegram_recipients'), [
    { owner_email: PARTNER, chat_id: 501 },
  ]);
  assert.equal(await link(502, await code(OWNER)), true);

  const visible = await asUser(
    db,
    OWNER,
    'select owner_email, kinds, unreachable_at from public.telegram_recipients',
  );
  assert.deepEqual(
    visible.rows.map((row) => row.owner_email),
    [OWNER],
  );
  await expectFailure(
    asUser(db, OWNER, 'select chat_id from public.telegram_recipients'),
    /permission denied/,
  );

  await expectFailure(
    asUser(db, OWNER, `select public.set_notification_kinds('{test}')`),
    /telegram_recipients_kinds_check/,
  );
  await asUser(db, PARTNER, `select public.set_notification_kinds('{attention,info,info}')`);
  assert.deepEqual(
    await one('select kinds from public.telegram_recipients where owner_email = $1', [PARTNER]),
    ['attention', 'info'],
  );

  // ── Outbox: one row per recipient who wants this kind, dedupe, limits ────
  const photoId = await notify(
    'photo_request',
    ' Сфотографуй ',
    'A & <b>',
    '/packaged-products',
    'k1',
  );
  assert.ok(photoId);
  assert.equal(await notify('photo_request', 'Again', '', null, 'k1'), null);
  assert.equal(
    await notify('attention', 'Both', 'x', null, 'k'.repeat(900)),
    await one(`select id from public.notifications where title = 'Both'`),
  );
  assert.equal(await notify('attention', 'Both', 'x', null, 'k'.repeat(900)), null);
  assert.deepEqual(
    await q(`
      select n.title, r.owner_email from public.notification_deliveries d
      join public.notifications n on n.id = d.notification_id
      join public.telegram_recipients r on r.id = d.recipient_id
      order by d.notification_id = '${photoId}' desc, r.owner_email
    `),
    [
      { title: 'Сфотографуй', owner_email: OWNER },
      { title: 'Both', owner_email: OWNER },
      { title: 'Both', owner_email: PARTNER },
    ],
  );
  await expectFailure(notify('test', 'x', 'x'), /Invalid notification kind/);
  await expectFailure(notify('info', '  ', 'x'), /title is required/);
  for (const url of [
    'https://bank-login.example',
    'http://a.example',
    'javascript:alert(1)',
    '//evil.example',
    '/\\evil',
    '/a b',
  ]) {
    await expectFailure(notify('info', 'x', 'x', url), /must be an app path/);
  }
  assert.ok(await notify('info', 'x'.repeat(500), 'y'.repeat(9000), '/'), 'long text is cut');
  await db.exec(`delete from public.notifications where length(title) = 200`);

  // ── Dispatch: status reports, claims without double sending ──────────────
  await db.exec(`insert into vault.decrypted_secrets values
    ('project_url', 'https://ref.supabase.co'), ('receipt_import_cron_token', 'cron-token')`);
  assert.equal(await tick(), true);
  assert.deepEqual(await q('select url, headers from net.calls'), [
    {
      url: 'https://ref.supabase.co/functions/v1/agent-dispatch',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer cron-token' },
    },
  ]);
  assert.equal(await tick(), false, 'the call in flight is not repeated at once');
  await age('30 seconds');
  assert.equal(await tick(), false, 'an unanswered call doubles the wait');
  await age('30 seconds');
  assert.equal(await tick(), true);

  // A missing bot token leaves the queue alone and stops the calls.
  assert.equal(await begin(false, false), false);
  assert.equal(await claimDelivery(), null);
  await age('5 minutes');
  assert.equal(await tick(), false);
  await age('6 hours');
  assert.equal(await tick(), true, 'looked at again after six hours');
  assert.equal(await begin(true, false), true, 'a new token is verified first');
  await db.query('select public.record_telegram_bot(true, $1)', ['example_bot']);
  assert.equal(await begin(true, false), false);

  const first = await claimDelivery();
  assert.deepEqual(
    { ...first, delivery_id: null, claim_id: null },
    {
      delivery_id: null,
      claim_id: null,
      chat_id: 502,
      title: 'Сфотографуй',
      body: 'A & <b>',
      url: '/packaged-products',
      app_url: 'https://app.example.com',
    },
  );
  const second = await claimDelivery();
  assert.notEqual(second.delivery_id, first.delivery_id);
  const third = await claimDelivery();
  assert.equal(await claimDelivery(), null, 'a claimed message is not handed out twice');
  await finishDelivery(first, 'sent');
  assert.equal(
    await one('select status from public.notification_deliveries where id = $1', [
      first.delivery_id,
    ]),
    'sent',
  );

  // Flood control holds the whole bot and does not use up the attempt.
  await finishDelivery(second, 'rate_limited', 'http_429', 40);
  assert.equal(await claimDelivery(), null);
  assert.equal(await tick(), false);
  await age('41 seconds');
  const again = await claimDelivery();
  assert.equal(again.delivery_id, second.delivery_id);
  assert.equal(
    await one('select attempts from public.notification_deliveries where id = $1', [
      again.delivery_id,
    ]),
    1,
  );
  await finishDelivery(second, 'sent');
  assert.equal(
    await one('select status from public.notification_deliveries where id = $1', [
      again.delivery_id,
    ]),
    'sending',
    'an outdated claim cannot finish the delivery',
  );

  // A lost answer: retried with growing pauses, then given up.
  await finishDelivery(again, 'retry', 'network');
  assert.equal(await claimDelivery(), null);
  await age('61 seconds');
  const crashed = await claimDelivery();
  assert.equal(crashed.delivery_id, second.delivery_id);
  await age('61 seconds');
  const recovered = await claimDelivery();
  assert.equal(recovered.delivery_id, second.delivery_id, 'an expired lease is taken over');
  await db.query('update public.notification_deliveries set attempts = 8 where id = $1', [
    recovered.delivery_id,
  ]);
  await finishDelivery(recovered, 'retry', 'network');
  assert.equal(
    await one('select status from public.notification_deliveries where id = $1', [
      recovered.delivery_id,
    ]),
    'failed',
  );

  // A blocked bot stops everything for that chat until it says /start again.
  await finishDelivery(third, 'sent');
  await notify('info', 'One', '');
  await notify('info', 'Two', '');
  const blocked = await claimDelivery();
  await finishDelivery(blocked, 'unreachable', 'http_403');
  const blockedOwner = await one(
    'select owner_email from public.telegram_recipients where unreachable_at is not null',
  );
  await notify('info', 'Three', '');
  assert.equal(
    await one(
      `select count(*)::int from public.notification_deliveries d
       join public.telegram_recipients r on r.id = d.recipient_id
       where r.owner_email = $1 and d.status in ('pending', 'sending')`,
      [blockedOwner],
    ),
    0,
  );
  const blockedChat = blockedOwner === OWNER ? 502 : 501;
  assert.equal(await one('select public.resume_telegram_chat($1)', [blockedChat]), true);
  assert.equal(await one('select public.resume_telegram_chat(999)'), false);

  // A refused token stops the calls; the owner's check starts them again.
  const refused = await claimDelivery();
  await finishDelivery(refused, 'token_rejected', 'http_401');
  await age('1 minute');
  assert.equal(await begin(true, false), false);
  assert.equal(await claimDelivery(), null);
  await db.exec('delete from net.calls');
  await asUser(db, OWNER, 'select public.request_notification_status_check()');
  assert.equal(await one('select count(*)::int from net.calls'), 1);
  await asUser(db, OWNER, 'select public.request_notification_status_check()');
  assert.equal(await one('select count(*)::int from net.calls'), 1, 'checks are rate limited');
  let overview = (await asUser(db, OWNER, 'select * from public.notification_overview()')).rows[0];
  assert.equal(overview.telegram_status, 'rejected');
  assert.equal(overview.check_pending, true);
  assert.equal(await begin(true, true), true);
  await db.query('select public.record_telegram_bot(true, $1)', ['example_bot']);
  overview = (await asUser(db, OWNER, 'select * from public.notification_overview()')).rows[0];
  assert.deepEqual(overview, {
    telegram_status: 'ready',
    telegram_bot_username: 'example_bot',
    claude_status: 'ready',
    check_pending: false,
    wakeups_pending: 0,
    wakeup_reasons: {},
    wakeup_blocker: 'idle',
    wakeup_next_at: null,
    wakeups_last_day: 0,
    wakeup_daily_cap: 12,
    wakeup_min_gap_minutes: 10,
  });

  // Old messages expire instead of arriving a day late.
  await db.exec(`update public.notification_deliveries set created_at = now() - interval '25 hours'
                 where status = 'pending'`);
  assert.equal(await tick(), false);
  assert.equal(await claimDelivery(), null);

  // The test message goes to the caller only and calls the function right away.
  await db.exec('delete from net.calls');
  await asUser(db, PARTNER, 'select public.send_test_notification()');
  assert.equal(await one('select count(*)::int from net.calls'), 1);
  const test = await claimDelivery();
  assert.equal(test.chat_id, 501);
  assert.equal(await claimDelivery(), null);
  await finishDelivery(test, 'sent');
  for (let index = 0; index < 4; index += 1) {
    await asUser(db, PARTNER, 'select public.send_test_notification()');
  }
  await expectFailure(
    asUser(db, PARTNER, 'select public.send_test_notification()'),
    /Too many test messages/,
  );

  // Unlinking removes the queued messages too, from the page and with /stop.
  await notify('info', 'Unlink me', '');
  await asUser(db, PARTNER, 'select public.unlink_telegram()');
  assert.equal(await one('select public.stop_telegram_chat(501)'), false);
  assert.equal(await one('select public.stop_telegram_chat(502)'), true);
  assert.equal(await one('select count(*)::int from public.notification_deliveries'), 0);
  assert.ok(await notify('info', 'Nobody is linked', ''), 'still stored');
  await expectFailure(
    asUser(db, PARTNER, 'select public.send_test_notification()'),
    /Telegram is not linked/,
  );

  await db.exec(`insert into public.notifications (kind, title)
                 select 'info', 'bulk ' || n from generate_series(1, 60) n`);
  await expectFailure(notify('info', 'One too many', ''), /rate limit/);
  await db.exec('delete from public.notifications');

  // ── Wake-ups: collected, fired once, never twice ─────────────────────────
  await resetWakeups();
  await db.exec('delete from net.calls');
  await db.exec(`
    insert into public.receipt_import_batches (id, paid_by) values ('${ULID('B1')}', '${OWNER}');
    insert into public.receipt_import_files (id, batch_id, status)
      select lpad('F' || n, 26, '0'), '${ULID('B1')}', 'awaiting_agent' from generate_series(1, 10) n;
    insert into public.receipt_import_files (id, batch_id, status)
      values ('${ULID('FQ')}', '${ULID('B1')}', 'queued');
    insert into public.packaging_inbox_files (id) values ('${ULID('P1')}');
    insert into public.packaging_inbox_files (id, status) values ('${ULID('P2')}', 'ignored');
  `);
  assert.equal((await pending()).length, 11);
  assert.equal(await blocker(), 'collecting');
  assert.equal(await tick(), false);
  assert.equal(await claimWakeup(), null);

  await age('46 seconds');
  assert.equal(await tick(), true);
  const wakeup = await claimWakeup();
  assert.deepEqual(wakeup.reasons, { receipt_awaiting_recognition: 10, packaging_photo: 1 });
  assert.equal(await claimWakeup(), null, 'an overlapping invocation gets nothing');
  await finishWakeup(wakeup.id, 'started', 200, 'https://claude.ai/code/session_1');
  assert.equal(await blocker(), 'idle');
  assert.equal(await one('select count(*)::int from public.agent_wakeup_requests'), 0);
  const history = await asUser(
    db,
    PARTNER,
    'select status, reasons, session_url from public.agent_wakeups',
  );
  assert.deepEqual(history.rows, [
    {
      status: 'started',
      reasons: { receipt_awaiting_recognition: 10, packaging_photo: 1 },
      session_url: 'https://claude.ai/code/session_1',
    },
  ]);
  const strangerView = await asUser(db, STRANGER, 'select * from public.agent_wakeups');
  assert.equal(strangerView.rows.length, 0);

  // The same file wakes Claude again only when it enters the state again.
  await db.exec(
    `update public.receipt_import_files set error_message = 'x' where id = '${ULID('F1')}'`,
  );
  assert.equal((await pending()).length, 0);
  await db.exec(`
    update public.receipt_import_files set status = 'queued' where id = '${ULID('F1')}';
    update public.receipt_import_files set status = 'awaiting_agent' where id = '${ULID('F1')}';
    update public.receipt_import_files set status = 'queued' where id = '${ULID('F1')}';
    update public.receipt_import_files set status = 'awaiting_agent' where id = '${ULID('F1')}';
  `);
  assert.deepEqual(await pending(), [
    {
      reason: 'receipt_awaiting_recognition',
      dedupe_key: `receipt_import_file:${ULID('F1')}`,
    },
  ]);

  // Minimum gap, then an active run, then a finished one.
  await age('1 minute');
  assert.equal(await blocker(), 'min_gap');
  assert.equal(await tick(), false);
  await db.exec(`insert into public.agent_runs (id) values ('run1')`);
  await age('10 minutes');
  assert.equal(await blocker(), 'run_active');
  assert.equal(await tick(), false);
  assert.equal(await claimWakeup(), null);
  await db.exec(`update public.agent_runs set finished_at = now()`);
  assert.equal(await blocker(), null);

  // What the run has dealt with meanwhile does not cause another one.
  await db.exec(
    `update public.receipt_import_files set status = 'queued' where id = '${ULID('F1')}'`,
  );
  assert.equal(await tick(), false);
  assert.equal((await pending()).length, 0);

  // Free text never reaches the queue, and neither does an endless one.
  await resetWakeups();
  await wake(`Receipt of ${OWNER}`);
  await wake('manual_request', 'same');
  await wake('manual_request', 'same');
  assert.deepEqual(await pending(), [
    { reason: 'other', dedupe_key: null },
    { reason: 'manual_request', dedupe_key: 'same' },
  ]);
  await db.exec(`select public.request_agent_wakeup('flood') from generate_series(1, 600)`);
  assert.equal((await pending()).length, 500);

  // ── Failures ─────────────────────────────────────────────────────────────
  // Rate limited: the requests go back, Retry-After is respected.
  await resetWakeups();
  await wake('manual_request', 'r1');
  await age('46 seconds');
  let attempt = await claimWakeup();
  await wake('manual_request', 'r1');
  await finishWakeup(attempt.id, 'failed', 429, null, 'rate_limit_error', 600);
  assert.equal((await pending()).length, 1, 'requests do not pile up');
  assert.equal(await blocker(), 'backoff');
  await age('9 minutes');
  assert.equal(await blocker(), 'backoff');
  await age('2 minutes');
  attempt = await claimWakeup();
  assert.ok(attempt, 'a refused call does not count towards the gap');
  await finishWakeup(attempt.id, 'failed', 503, null, 'overloaded_error');
  const waitMinutes = await one(
    `select round(extract(epoch from claude_retry_at - now()) / 60)::int from public.agent_dispatch_state`,
  );
  assert.equal(waitMinutes, 2, 'the pause doubles');

  // Unknown outcome: no second call while the first run may be starting...
  await age('3 minutes');
  attempt = await claimWakeup();
  await finishWakeup(attempt.id, 'unknown', null, null, 'network');
  assert.equal(await blocker(), 'outcome_unknown');
  await age('5 minutes');
  assert.equal(await tick(), false);
  // ...and the run that did start settles it.
  await db.exec(`insert into public.agent_runs (id, finished_at) values ('run2', now())`);
  await tick();
  assert.equal(
    await one('select status from public.agent_wakeups where id = $1', [attempt.id]),
    'started',
  );
  assert.equal(await one('select count(*)::int from public.agent_wakeup_requests'), 0);

  // No run in ten minutes: tried again, and still counted against the cap.
  await resetWakeups();
  await wake('manual_request', 'r2');
  await age('46 seconds');
  attempt = await claimWakeup();
  assert.equal(await claimWakeup(), null, 'a crashed invocation leaves an unresolved claim');
  await age('11 minutes');
  assert.equal(await tick(), true);
  assert.deepEqual(await q('select status, error, may_have_started from public.agent_wakeups'), [
    { status: 'failed', error: 'no_run_appeared', may_have_started: true },
  ]);
  assert.equal((await pending()).length, 1);

  // Refused token or paused task: no more calls, one message to the owner.
  await db.exec('delete from public.agent_wakeups');
  attempt = await claimWakeup();
  await finishWakeup(attempt.id, 'rejected', 401, null, 'authentication_error');
  assert.equal(await blocker(), 'rejected');
  await age('30 minutes');
  assert.equal(await tick(), false);
  assert.deepEqual(await q('select kind, url from public.notifications'), [
    { kind: 'attention', url: '/settings' },
  ]);
  await begin(true, true);
  assert.equal(await blocker(), 'rejected', 'an ordinary invocation does not clear it');
  await asUser(db, OWNER, 'select public.request_notification_status_check()');
  await begin(true, true);
  attempt = await claimWakeup();
  assert.ok(attempt, 'the check on the settings page allows a new attempt');
  await finishWakeup(attempt.id, 'rejected', 401);
  assert.equal(await one('select count(*)::int from public.notifications'), 1, 'one note a day');
  await begin(true, false);
  assert.equal(await blocker(), 'not_configured');

  // Daily cap; zero switches Claude off.
  await resetWakeups();
  await db.exec(`
    insert into public.agent_wakeups (status, created_at)
    select 'started', now() - n * interval '1 hour' from generate_series(1, 12) n
  `);
  await wake('manual_request');
  await db.exec(`update public.agent_wakeup_requests set created_at = now() - interval '1 minute'`);
  assert.equal(await blocker(), 'daily_cap');
  assert.equal(
    await one(
      `select round(extract(epoch from next_at - now()) / 3600)::int from public.agent_wakeup_queue_state()`,
    ),
    12,
  );
  await db.exec('update public.agent_dispatch_state set daily_cap = 13');
  assert.equal(await blocker(), null);
  await db.exec('update public.agent_dispatch_state set daily_cap = 0');
  assert.equal(await blocker(), 'daily_cap');
  await db.exec('update public.agent_dispatch_state set daily_cap = 12');

  // ── Files that a run left behind ─────────────────────────────────────────
  const finishFiles = () =>
    db.exec(`
      update public.receipt_import_files set status = 'queued' where status = 'awaiting_agent';
      update public.packaging_inbox_files set status = 'processed' where status = 'new';
    `);
  const leaveFiles = async (prefix) => {
    await finishFiles();
    await resetWakeups();
    await db.exec(`
      insert into public.receipt_import_files (id, batch_id, status) values
        ('${ULID(`${prefix}1`)}', '${ULID('B1')}', 'awaiting_agent'),
        ('${ULID(`${prefix}2`)}', '${ULID('B1')}', 'awaiting_agent');
      insert into public.packaging_inbox_files (id) values ('${ULID(`${prefix}3`)}');
    `);
    await later('46 seconds');
    const { id } = await claimWakeup();
    await finishWakeup(id, 'started', 200);
  };
  const leftovers = (prefix) => [
    { reason: 'still_waiting', dedupe_key: `receipt_import_file:${ULID(`${prefix}1`)}` },
    { reason: 'still_waiting', dedupe_key: `receipt_import_file:${ULID(`${prefix}2`)}` },
    { reason: 'still_waiting', dedupe_key: `packaging_inbox_file:${ULID(`${prefix}3`)}` },
  ];

  // The run registers and then dies: three hours of silence, not a minute less.
  await leaveFiles('L');
  await db.exec(`insert into public.agent_runs (id) values ('dead')`);
  await later('2 hours 50 minutes');
  await tick();
  assert.deepEqual(await pending(), []);
  await later('15 minutes');
  await tick();
  assert.deepEqual(await pending(), leftovers('L'));
  assert.equal(await blocker(), 'collecting', 'the usual gap and cap still apply');
  // A file that is done, or that asks by itself again, is not counted twice.
  await db.exec(`
    update public.packaging_inbox_files set status = 'processed' where id = '${ULID('L3')}';
    update public.receipt_import_files set status = 'queued' where id = '${ULID('L2')}';
    update public.receipt_import_files set status = 'awaiting_agent' where id = '${ULID('L2')}';
  `);
  await later('46 seconds');
  attempt = await claimWakeup();
  assert.deepEqual(attempt.reasons, { still_waiting: 2 });

  // No answer and no run: not fired again after ten minutes like a new event.
  await finishWakeup(attempt.id, 'unknown', 504);
  await later('11 minutes');
  await tick();
  assert.deepEqual(await pending(), []);
  await later('5 hours');
  await tick();
  assert.deepEqual(await pending(), [], 'the second pause is six hours');

  // A run at work is left alone however long it takes.
  await db.exec(`insert into public.agent_runs (id) values ('busy')`);
  await later('20 hours');
  await db.exec(`update public.agent_runs set heartbeat_at = now() where id = 'busy'`);
  await tick();
  assert.deepEqual(await pending(), []);
  await db.exec(`update public.agent_runs set finished_at = now() where id = 'busy'`);
  await finishFiles();
  await later('30 hours');
  await tick();
  assert.deepEqual(await pending(), [], 'nothing waits, nothing is asked');

  /** Hours after the last event at which leftovers started a run. */
  async function retryHours(prefix, hours, afterFire) {
    await leaveFiles(prefix);
    const fired = [];
    for (let minutes = 30; minutes <= hours * 60; minutes += 30) {
      await later('29 minutes');
      await tick();
      await later('1 minute');
      const claimed = await claimWakeup();
      if (!claimed) continue;
      assert.deepEqual(Object.keys(claimed.reasons), ['still_waiting']);
      await finishWakeup(claimed.id, 'started', 200);
      await afterFire();
      fired.push(minutes / 60);
    }
    return fired;
  }
  // The simulation moves in half hours, so a gap may come out that much longer.
  const gaps = (hours) => hours.map((hour, index) => Math.floor(hour - (hours[index - 1] ?? 0)));
  // Every session dies at once: three runs on the first day, then one a day.
  const broken = await retryHours('M', 120, async () => {});
  assert.deepEqual(gaps(broken), [3, 6, 12, 24, 24, 24]);
  // Every session gets one file done: a steady pace, but four a day at most.
  const steady = await retryHours('N', 48, () =>
    db.exec(`
      update public.receipt_import_files set agent_submitted_at = now()
      where id = '${ULID('FQ')}'
    `),
  );
  assert.deepEqual(gaps(steady.slice(0, 4)), [3, 3, 3, 3]);
  assert.equal(steady.length, 8);
  assert.ok(steady.every((hour, index) => index < 4 || hour - steady[index - 4] >= 24));
  await finishFiles();
  await db.exec(`
    update public.receipt_import_files set agent_submitted_at = null where id = '${ULID('FQ')}'
  `);

  // ── New receipts ─────────────────────────────────────────────────────────
  await resetWakeups();
  await db.exec(`
    insert into public.products (id, name, category, store, packaging_not_applicable) values
      ('${ULID('PR1')}', 'Haferflocken', 'Бакалія', 'Shop', false),
      ('${ULID('PR2')}', 'Pfand 0,25', 'Pfand', 'Shop', false),
      ('${ULID('PR3')}', 'Bananen', 'Овочі/фрукти', 'Shop', false),
      ('${ULID('PR4')}', 'Cappuccino', 'Кафе/ресторани', 'Shop', false),
      ('${ULID('PR5')}', 'Flagged', 'Бакалія', 'Shop', true),
      ('${ULID('PR6')}', 'Dismissed', 'Бакалія', 'Shop', false),
      ('${ULID('PR7')}', 'Papiertüte', 'Бакалія', 'Shop', false);
    insert into public.photo_requests values ('q1', '${ULID('PR6')}', 'dismissed');
    insert into public.product_lookup_log values
      ('${ULID('PR7')}', 'not_needed'), ('${ULID('PR1')}', 'not_found');
  `);
  let sequence = 0;
  // Receipt and item in one transaction, as both real write paths do it.
  async function saveReceipt({ product, qty = 1, days = 0, agent = false, photo = null }) {
    sequence += 1;
    const id = ULID(`R${sequence}`);
    await db.transaction(async (tx) => {
      await tx.query(
        `insert into public.receipts (id, date, store, currency, total_orig, fx_rate_eur,
           total_eur, paid_by, source, photo_path)
         values ($1, current_date - $2::int, 'Shop', 'EUR', 1, 1, 1, $3, 'photo', $4)`,
        [id, days, OWNER, photo],
      );
      await tx.query(
        `insert into public.items (id, receipt_id, product_id, product_name, category, qty,
           unit_price_orig, total_orig, total_eur, consumed_by)
         select $1, $2, p.id, p.name, p.category, $4, 1, 1, 1, 'shared'
         from public.products p where p.id = $3`,
        [ULID(`I${sequence}`), id, ULID(product), qty],
      );
      if (agent) {
        await tx.query(
          `insert into public.receipt_import_files (id, batch_id, status, receipt_id, agent_submitted_at)
           values ($1, $2, 'saved', $3, now())`,
          [ULID(`A${sequence}`), ULID('B1'), id],
        );
      }
    });
    return id;
  }
  await saveReceipt({ product: 'PR2' });
  await saveReceipt({ product: 'PR3', qty: 0.75 });
  await saveReceipt({ product: 'PR4' });
  await saveReceipt({ product: 'PR5' });
  await saveReceipt({ product: 'PR6' });
  await saveReceipt({ product: 'PR7' });
  await saveReceipt({ product: 'PR1', days: 30 });
  await saveReceipt({ product: 'PR1', agent: true });
  // Saved by hand from review: the file is linked in a later transaction.
  await db.exec(`
    insert into public.receipt_import_files (id, batch_id, status, storage_path, agent_submitted_at)
    values ('${ULID('G1')}', '${ULID('B1')}', 'needs_review', 'inbox/g1.pdf', now()),
           ('${ULID('G2')}', '${ULID('B1')}', 'needs_review', 'inbox/g2.pdf', now()),
           ('${ULID('G3')}', '${ULID('B1')}', 'needs_review', 'inbox/g3.pdf', null)
  `);
  await saveReceipt({ product: 'PR1', photo: 'inbox/g1.pdf' });
  assert.deepEqual(await pending(), [], 'none of these needs Claude');
  const linkedLater = await saveReceipt({ product: 'PR1' });
  assert.equal((await pending()).length, 1);
  await db.query('update public.receipt_import_files set receipt_id = $1 where id = $2', [
    linkedLater,
    ULID('G2'),
  ]);
  await tick();
  assert.deepEqual(await pending(), [], 'the link is noticed before a run starts');
  const takenOver = await saveReceipt({ product: 'PR1', photo: 'inbox/g3.pdf' });
  assert.deepEqual(
    await pending(),
    [{ reason: 'receipt_without_cards', dedupe_key: `receipt:${takenOver}` }],
    'a file the owner took over from Claude counts as an ordinary receipt',
  );
  await db.exec('delete from public.agent_wakeup_requests');
  const fresh = await saveReceipt({ product: 'PR1' });
  assert.deepEqual(await pending(), [
    { reason: 'receipt_without_cards', dedupe_key: `receipt:${fresh}` },
  ]);
  await db.exec(
    `update public.products set packaging_not_applicable = true where id = '${ULID('PR1')}'`,
  );
  await tick();
  assert.deepEqual(await pending(), [], 'the product was sorted out before the run');
  await db.exec(
    `update public.products set packaging_not_applicable = false where id = '${ULID('PR1')}'`,
  );

  // A broken wake-up queue must never cost a receipt or an upload.
  await db.exec('alter table public.agent_wakeup_requests rename to broken');
  const survived = await saveReceipt({ product: 'PR1' });
  await db.exec(`
    insert into public.receipt_import_files (id, batch_id, status)
      values ('${ULID('FX')}', '${ULID('B1')}', 'awaiting_agent');
    insert into public.packaging_inbox_files (id) values ('${ULID('PX')}');
  `);
  assert.equal(await one('select count(*)::int from public.receipts where id = $1', [survived]), 1);
  assert.equal(
    await one('select count(*)::int from public.receipt_import_files where id = $1', [ULID('FX')]),
    1,
  );

  console.log('notification and wake-up SQL tests passed');
} finally {
  await db.close();
}
