import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { applyMigration, createDatabaseBefore } from './lib/pglite-full-schema.mjs';

const MIGRATION = '20261229100000_agent_receipt_intake.sql';
const OWNER = 'a@example.com';
const OTHER = 'b@example.com';
const STRANGER = 'stranger@example.com';
const ULID = (prefix) => prefix.padEnd(26, '0');
const SOURCE = ULID('SRC1');
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

const db = await createDatabaseBefore(MIGRATION);
await db.exec(`alter table storage.objects add column metadata jsonb`);
let sequence = 0;
const nextId = (prefix) => ULID(`${prefix}${String((sequence += 1)).padStart(6, '0')}`);

async function asRole(role, email, sql, params = []) {
  await db.query(`select set_config('test.jwt', $1, false)`, [
    email ? JSON.stringify({ email }) : '',
  ]);
  await db.exec(`set role ${role}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const asUser = (email, sql, params) => asRole('authenticated', email, sql, params);
const asService = (sql, params) => asRole('service_role', null, sql, params);
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;

async function expectFailure(promise, expected) {
  await assert.rejects(promise, (error) => {
    assert.match(String(error.message), expected);
    return true;
  });
}

async function storeObject(bucket, path, size = 100) {
  await db.query(
    `insert into storage.objects (bucket_id, name, metadata)
     values ($1, $2, jsonb_build_object('size', $3::bigint))`,
    [bucket, path, size],
  );
}

async function registerMail(files, message = {}) {
  const [{ result }] = await asService(
    `select public.register_email_import_message($1, $2::jsonb, $3, $4::jsonb) as result`,
    [
      SOURCE,
      JSON.stringify({
        id: nextId('MSG'),
        provider_message_id: `mail${String(sequence)}`,
        received_at: '2026-12-28T10:00:00Z',
        sender: 'noreply@app.edeka.de',
        subject: 'Vielen Dank',
        reason: files.length ? null : 'sender_not_allowed',
        ...message,
      }),
      nextId('BATCH'),
      JSON.stringify(files),
    ],
  );
  return result;
}

async function mailFile(content, mimeType = 'application/pdf') {
  const id = nextId('MAIL');
  const path = `${OWNER}/email/${SOURCE}/${id}.${mimeType === 'text/plain' ? 'txt' : 'pdf'}`;
  await storeObject('receipts', path);
  return {
    id,
    original_filename: 'eBon.pdf',
    mime_type: mimeType,
    original_size_bytes: 10,
    content_sha256: sha256(content),
    storage_path: path,
  };
}

async function registerDrive(folder, providerFileId, content, overrides = {}) {
  const id = nextId('DRV');
  const path =
    folder === 'receipts'
      ? `${OWNER}/drive/${SOURCE}/${id}.pdf`
      : `inbox/${SOURCE}/${id}.${overrides.mime_type === 'application/pdf' ? 'pdf' : 'jpg'}`;
  if (!overrides.reason) await storeObject(folder === 'receipts' ? 'receipts' : 'packaging', path);
  const [{ result }] = await asService(
    `select public.register_drive_import_file($1, $2, $3::jsonb, $4) as result`,
    [
      SOURCE,
      folder,
      JSON.stringify({
        log_id: nextId('LOG'),
        id,
        provider_file_id: providerFileId,
        revision: sha256(content),
        original_filename: 'scan',
        file_created_at: '2026-12-28T11:00:00Z',
        mime_type: folder === 'receipts' ? 'application/pdf' : 'image/jpeg',
        original_size_bytes: 100,
        content_sha256: sha256(content),
        storage_path: path,
        ...overrides,
      }),
      nextId('BATCH'),
    ],
  );
  return { id, path, ...result };
}

async function fileRow(id) {
  const [row] = await rows(`select * from public.receipt_import_files where id = $1`, [id]);
  return row;
}

async function claim() {
  return asService(`select * from public.claim_receipt_import_jobs(1)`);
}

function amazonOrder(orderId, overrides = {}) {
  const id = nextId('RCPT');
  return {
    receipt: {
      id,
      date: '2026-12-20',
      time: '10:15:00',
      store: 'Amazon',
      currency: 'EUR',
      merchant_order_id: orderId,
      total_orig: 15.98,
      fx_rate_eur: 1,
      total_eur: 15.98,
      ...overrides,
    },
    items: [
      {
        id: nextId('ITEM'),
        price_id: nextId('PRICE'),
        product_candidate_id: nextId('PROD'),
        product_name: 'Widerstandsbänder',
        product_url: 'https://www.amazon.de/dp/B000000001',
        product_image_url: 'https://m.media-amazon.com/images/I/1.jpg',
        category: 'Інше',
        qty: 2,
        unit_price_orig: 7.99,
        discount_orig: 0,
        total_orig: 15.98,
        total_eur: 15.98,
        price_net: 7.99,
      },
    ],
  };
}

async function submitAndFinalize(fileId, order) {
  await asService(`select public.submit_agent_receipt_json($1, $2::jsonb)`, [
    fileId,
    JSON.stringify({ items: [{}] }),
  ]);
  const [job] = await claim();
  assert.equal(job.import_file_id, fileId);
  const [{ result }] = await asService(
    `select public.finalize_receipt_import($1, $2, $3::jsonb, $4::jsonb, $5::jsonb) as result`,
    [
      fileId,
      job.msg_id,
      JSON.stringify(order.receipt),
      JSON.stringify(order.items),
      JSON.stringify({ total_orig: order.receipt.total_orig }),
    ],
  );
  return result;
}

try {
  await db.query(`insert into public.app_users (email) values ($1), ($2)`, [OWNER, OTHER]);
  // A connection made before the deploy, with the domains the owner already chose.
  const [{ token }] = await asUser(
    OWNER,
    `select public.create_email_import_source($1, $2, now() - interval '30 days', $3) as token`,
    [SOURCE, OTHER, ['edeka.de', 'amazon.de']],
  );
  await applyMigration(db, MIGRATION);

  // ── Existing connections stop calling the paid API by themselves ──────────
  assert.deepEqual(
    await asUser(OWNER, `select id, recognition_mode from public.email_import_sources`),
    [{ id: SOURCE, recognition_mode: 'agent' }],
  );

  // ── A mail document waits: no queue message, batch still unfinished ───────
  const mailPdf = await mailFile('mail-1');
  const first = await registerMail([mailPdf]);
  // The function deployed before the migration deletes everything not 'queued'.
  assert.deepEqual(first.files, [{ id: mailPdf.id, status: 'queued' }]);
  assert.equal((await fileRow(mailPdf.id)).status, 'awaiting_agent');
  assert.deepEqual(await rows(`select * from pgmq.messages`), []);
  const [batch] = await rows(`select status, completed_at from public.receipt_import_batches`);
  assert.deepEqual(batch, { status: 'processing', completed_at: null });

  assert.deepEqual(
    await asService(
      `select file_id, source_kind, original_filename, mime_type, storage_path, sender, subject,
              paid_by, received_at = '2026-12-28T10:00:00Z' as received
       from public.list_agent_receipt_files()`,
    ),
    [
      {
        file_id: mailPdf.id,
        source_kind: 'email',
        original_filename: 'eBon.pdf',
        mime_type: 'application/pdf',
        storage_path: mailPdf.storage_path,
        sender: 'noreply@app.edeka.de',
        subject: 'Vielen Dank',
        paid_by: OTHER,
        received: true,
      },
    ],
  );

  // Even a stray queue message cannot hand a waiting file to the API worker.
  await db.query(`select pgmq.send('receipt_imports', $1::jsonb)`, [
    JSON.stringify({ import_file_id: mailPdf.id }),
  ]);
  assert.deepEqual(await claim(), []);
  assert.equal((await fileRow(mailPdf.id)).status, 'awaiting_agent');
  assert.deepEqual(await rows(`select * from pgmq.messages`), []);

  // ── Same content from another place is a duplicate of the waiting file ────
  const sameContent = await registerDrive('receipts', 'driveDuplicate', 'mail-1');
  assert.equal(sameContent.stored, false);
  assert.equal((await fileRow(sameContent.id)).duplicate_of_file_id, mailPdf.id);
  await asUser(OWNER, `select public.discard_receipt_import_file($1)`, [sameContent.id]);

  // ── Claude submits JSON: same limits as the person, then the normal queue ─
  await expectFailure(
    asService(`select public.submit_agent_receipt_json($1, $2::jsonb)`, [mailPdf.id, '[]']),
    /must be an object/,
  );
  await expectFailure(
    asService(`select public.submit_agent_receipt_json($1, $2::jsonb)`, [
      mailPdf.id,
      JSON.stringify({ items: [] }),
    ]),
    /between 1 and 500 items/,
  );
  await expectFailure(
    asUser(OWNER, `select public.submit_receipt_import_json($1, $2::jsonb)`, [
      mailPdf.id,
      JSON.stringify({ items: [{}] }),
    ]),
    /cannot accept manual JSON/,
  );
  await asService(`select public.submit_agent_receipt_json($1, $2::jsonb)`, [
    mailPdf.id,
    JSON.stringify({ items: [{}] }),
  ]);
  const submitted = await fileRow(mailPdf.id);
  assert.equal(submitted.status, 'queued');
  assert.deepEqual(submitted.manual_json, { items: [{}] });
  assert.ok(submitted.agent_submitted_at);
  await expectFailure(
    asService(`select public.submit_agent_receipt_json($1, $2::jsonb)`, [
      mailPdf.id,
      JSON.stringify({ items: [{}] }),
    ]),
    /cannot accept manual JSON/,
  );

  // A rejected submission comes back to review, and Claude may correct it there.
  const [job] = await claim();
  assert.equal(job.import_file_id, mailPdf.id);
  await asService(`select public.complete_manual_receipt_import_exception($1, $2, 'Сума')`, [
    mailPdf.id,
    job.msg_id,
  ]);
  assert.ok((await fileRow(mailPdf.id)).agent_submitted_at);
  await asService(`select public.submit_agent_receipt_json($1, $2::jsonb)`, [
    mailPdf.id,
    JSON.stringify({ items: [{}, {}] }),
  ]);
  const [retry] = await claim();
  await asService(`select public.complete_manual_receipt_import_exception($1, $2, 'Сума')`, [
    mailPdf.id,
    retry.msg_id,
  ]);
  // The person's own JSON is not Claude's submission.
  await asUser(OWNER, `select public.submit_receipt_import_json($1, $2::jsonb)`, [
    mailPdf.id,
    JSON.stringify({ items: [{}] }),
  ]);
  assert.equal((await fileRow(mailPdf.id)).agent_submitted_at, null);
  const [ownJob] = await claim();
  await asService(`select public.complete_manual_receipt_import_exception($1, $2, 'Сума')`, [
    mailPdf.id,
    ownJob.msg_id,
  ]);
  await asUser(OWNER, `select public.discard_receipt_import_file($1)`, [mailPdf.id]);
  assert.deepEqual(
    await rows(
      `select status, completed_at is not null as done from public.receipt_import_batches`,
    ),
    [{ status: 'completed', done: true }],
  );

  // ── Not a receipt ─────────────────────────────────────────────────────────
  const letter = await mailFile('letter', 'text/plain');
  await registerMail([letter]);
  await expectFailure(
    asService(`select public.reject_agent_receipt_file($1, 'receipt', 'x')`, [letter.id]),
    /not_receipt or uncertain/,
  );
  await asService(`select public.reject_agent_receipt_file($1, 'not_receipt', $2)`, [
    letter.id,
    'Рекламний лист',
  ]);
  const rejected = await fileRow(letter.id);
  assert.deepEqual(
    [rejected.status, rejected.document_kind, rejected.exception_kind, rejected.error_message],
    ['needs_review', 'not_receipt', 'not_receipt', 'Рекламний лист'],
  );
  await expectFailure(
    asService(`select public.reject_agent_receipt_file($1, 'uncertain', null)`, [letter.id]),
    /not waiting for the agent/,
  );
  const submitJson = (fileId) =>
    asService(`select public.submit_agent_receipt_json($1, $2::jsonb)`, [
      fileId,
      JSON.stringify({ items: [{}] }),
    ]);
  await expectFailure(submitJson(letter.id), /waits for a decision of the owner \(not_receipt\)/);

  // ── A file a person uploaded is theirs, unless Claude has worked on it ────
  const uploaded = nextId('UPLOAD');
  await storeObject('receipts', `${OWNER}/${uploaded}.pdf`);
  await db.query(
    `insert into public.receipt_import_files
       (id, batch_id, original_filename, mime_type, original_size_bytes, content_sha256,
        storage_path, status, exception_kind)
     select $1, b.id, 'own.pdf', 'application/pdf', 10, $2, $3, 'needs_review', 'validation'
     from public.receipt_import_batches b limit 1`,
    [uploaded, sha256('uploaded'), `${OWNER}/${uploaded}.pdf`],
  );
  await expectFailure(submitJson(uploaded), /was uploaded by a person/);
  await db.query(
    `update public.receipt_import_files set agent_submitted_at = now() where id = $1`,
    [uploaded],
  );
  for (const kind of ['possible_duplicate', 'uncertain', null]) {
    await db.query(`update public.receipt_import_files set exception_kind = $2 where id = $1`, [
      uploaded,
      kind,
    ]);
    await expectFailure(submitJson(uploaded), /waits for a decision of the owner/);
  }
  for (const kind of ['validation', 'save_failed', 'parse_failed']) {
    await db.query(
      `update public.receipt_import_files
       set status = 'needs_review', exception_kind = $2 where id = $1`,
      [uploaded, kind],
    );
    await submitJson(uploaded);
    assert.equal((await fileRow(uploaded)).status, 'queued');
  }
  await expectFailure(submitJson(uploaded), /cannot accept manual JSON/);
  await expectFailure(submitJson('unknown'), /cannot accept manual JSON/);
  await db.query(`delete from public.receipt_import_files where id = $1`, [uploaded]);
  await db.query(`delete from storage.objects where name = $1`, [`${OWNER}/${uploaded}.pdf`]);

  // «Це чек — повторити» is the paid API, chosen by the owner.
  await asUser(OWNER, `select public.requeue_receipt_import_file($1, true, false)`, [letter.id]);
  assert.equal((await fileRow(letter.id)).manual_json, null);
  await db.exec(`truncate pgmq.messages`);

  // ── The owner's button ────────────────────────────────────────────────────
  const impatient = await registerDrive('receipts', 'driveImpatient', 'impatient');
  await expectFailure(
    asUser(STRANGER, `select public.recognize_import_file_automatically($1)`, [impatient.id]),
    /Not authorized/,
  );
  await asUser(OTHER, `select public.recognize_import_file_automatically($1)`, [impatient.id]);
  assert.equal((await fileRow(impatient.id)).status, 'queued');
  assert.deepEqual(await rows(`select message from pgmq.messages`), [
    { message: { import_file_id: impatient.id } },
  ]);
  await expectFailure(
    asUser(OWNER, `select public.recognize_import_file_automatically($1)`, [impatient.id]),
    /not waiting for the agent/,
  );
  await db.exec(`truncate pgmq.messages`);

  // ── Order emails: metadata kept, one order is one receipt ─────────────────
  const orderMail = await mailFile('order', 'text/plain');
  await registerMail([orderMail]);
  const order = amazonOrder('302-1234567-1234567');
  const saved = await submitAndFinalize(orderMail.id, order);
  assert.deepEqual(saved, { status: 'saved', receipt_id: order.receipt.id });
  assert.deepEqual(
    await rows(
      `select r.merchant_order_id, r.photo_path, r.source, r.paid_by, i.product_url, i.product_image_url
       from public.receipts r join public.items i on i.receipt_id = r.id`,
    ),
    [
      {
        merchant_order_id: '302-1234567-1234567',
        photo_path: orderMail.storage_path,
        source: 'photo',
        paid_by: OTHER,
        product_url: 'https://www.amazon.de/dp/B000000001',
        product_image_url: 'https://m.media-amazon.com/images/I/1.jpg',
      },
    ],
  );

  // The shipping email of the same order, with another date, is the same receipt.
  const shippingMail = await mailFile('shipping', 'text/plain');
  await registerMail([shippingMail]);
  const shipping = await submitAndFinalize(
    shippingMail.id,
    amazonOrder('302-1234567-1234567', { date: '2026-12-22', time: null }),
  );
  assert.deepEqual(shipping, {
    status: 'saved',
    receipt_id: order.receipt.id,
    auto_duplicate: true,
  });

  // Another order of the same minute and total is not a duplicate of it.
  const secondOrderMail = await mailFile('order-2', 'text/plain');
  await registerMail([secondOrderMail]);
  const secondOrder = amazonOrder('302-7654321-7654321');
  assert.deepEqual(await submitAndFinalize(secondOrderMail.id, secondOrder), {
    status: 'saved',
    receipt_id: secondOrder.receipt.id,
  });

  // ── «Це інший чек — зберегти» keeps the JSON Claude has already read ──────
  const lookalikeMail = await mailFile('lookalike');
  await registerMail([lookalikeMail]);
  const lookalike = amazonOrder(null, { time: null });
  const possible = await submitAndFinalize(lookalikeMail.id, lookalike);
  assert.equal(possible.status, 'needs_review');
  await expectFailure(
    submitJson(lookalikeMail.id),
    /waits for a decision of the owner \(possible_duplicate\)/,
  );
  await asUser(OWNER, `select public.requeue_receipt_import_file($1, true, true)`, [
    lookalikeMail.id,
  ]);
  const kept = await fileRow(lookalikeMail.id);
  assert.deepEqual(kept.manual_json, { items: [{}] });
  assert.equal(kept.skip_duplicate_check, true);
  assert.equal(kept.agent_submitted_at, null, 'the pass was started by the owner');
  const [keptJob] = await claim();
  const [{ result: keptResult }] = await asService(
    `select public.finalize_receipt_import($1, $2, $3::jsonb, $4::jsonb, '{}'::jsonb) as result`,
    [
      lookalikeMail.id,
      keptJob.msg_id,
      JSON.stringify(lookalike.receipt),
      JSON.stringify(lookalike.items),
    ],
  );
  assert.equal(keptResult.receipt_id, lookalike.receipt.id);

  // ── Drive receipts: revisions of one file ─────────────────────────────────
  const scan = await registerDrive('receipts', 'driveScan', 'scan v1');
  assert.equal(scan.stored, true);
  assert.equal((await registerDrive('receipts', 'driveScan', 'scan v1')).status, 'known');
  // Re-saved without a change in content: a new revision, not a new document.
  const resaved = await registerDrive('receipts', 'driveScan', 'scan v1', { revision: 'rev-2' });
  assert.equal(resaved.status, 'known');
  assert.equal(
    (await registerDrive('receipts', 'driveScan', 'other', { revision: 'rev-2' })).status,
    'known',
  );
  const replaced = await registerDrive('receipts', 'driveScan', 'scan v2');
  assert.equal(replaced.stored, true);
  assert.equal((await fileRow(scan.id)).status, 'discarded');
  assert.equal((await fileRow(replaced.id)).status, 'awaiting_agent');
  assert.deepEqual(
    await asService(`select file_id, source_kind, sender from public.list_agent_receipt_files(10)`),
    [{ file_id: replaced.id, source_kind: 'drive', sender: null }],
  );
  await expectFailure(
    registerDrive('receipts', 'driveEvil', 'evil', {
      storage_path: `${OTHER}/drive/x/evil.pdf`,
    }),
    /Invalid email import file descriptor/,
  );
  await expectFailure(
    registerDrive('receipts', 'driveText', 'text', { mime_type: 'text/plain' }),
    /Invalid email import file descriptor/,
  );

  // ── Unsupported files are remembered, with a reason ───────────────────────
  const heic = await registerDrive('products', 'driveHeic', 'heic', {
    reason: 'unsupported_type:heic',
    mime_type: null,
    storage_path: null,
  });
  assert.deepEqual([heic.status, heic.stored], ['registered', false]);
  assert.equal(
    (await registerDrive('products', 'driveHeic', 'heic', { reason: 'unsupported_type:heic' }))
      .status,
    'known',
  );

  // ── Product labels go to the packaging inbox ──────────────────────────────
  const label = await registerDrive('products', 'driveLabel', 'label v1');
  assert.equal(label.stored, true);
  const copy = await registerDrive('products', 'driveLabelCopy', 'label v1');
  assert.deepEqual([copy.stored, copy.reason], [false, 'duplicate_content']);
  const newLabel = await registerDrive('products', 'driveLabel', 'label v2');
  assert.deepEqual(
    await rows(
      `select id, provider_file_id, status, storage_bucket, storage_path,
              file_created_at = '2026-12-28T11:00:00Z' as has_drive_time
       from public.packaging_inbox_files order by created_at, id`,
    ),
    [
      {
        id: label.id,
        provider_file_id: `driveLabel@${label.id}`,
        status: 'ignored',
        storage_bucket: 'packaging',
        storage_path: `inbox/${SOURCE}/${label.id}.jpg`,
        has_drive_time: true,
      },
      {
        id: newLabel.id,
        provider_file_id: 'driveLabel',
        status: 'new',
        storage_bucket: 'packaging',
        storage_path: `inbox/${SOURCE}/${newLabel.id}.jpg`,
        has_drive_time: true,
      },
    ],
  );
  // The history of a label Claude has already processed is not rewritten.
  await db.query(
    `update public.packaging_inbox_files set status = 'processed', note = 'ok' where id = $1`,
    [newLabel.id],
  );
  await registerDrive('products', 'driveLabel', 'label v3');
  const [processed] = await rows(
    `select status, note from public.packaging_inbox_files where id = $1`,
    [newLabel.id],
  );
  assert.deepEqual(processed, { status: 'processed', note: 'ok' });
  await expectFailure(
    registerDrive('products', 'driveBadPath', 'bad', { storage_path: 'inbox/x/y.jpg' }),
    /Invalid packaging inbox file descriptor/,
  );
  await expectFailure(registerDrive('other', 'driveOther', 'other'), /Invalid Drive folder/);

  // ── Who may read and call what ────────────────────────────────────────────
  assert.ok((await asUser(OWNER, `select id from public.drive_import_files`)).length > 0);
  assert.deepEqual(await asUser(OTHER, `select id from public.drive_import_files`), []);
  assert.ok((await asUser(OTHER, `select id from public.packaging_inbox_files`)).length > 0);
  assert.deepEqual(await asUser(STRANGER, `select id from public.packaging_inbox_files`), []);
  await expectFailure(
    asUser(OWNER, `update public.packaging_inbox_files set status = 'ignored'`),
    /permission denied/,
  );
  await expectFailure(
    asUser(OWNER, `select recognition_mode, token_hash from public.email_import_sources`),
    /permission denied/,
  );
  const allowed = await rows(`
    select p.oid::regprocedure::text as function, r.rolname as role
    from pg_proc p
    cross join pg_roles r
    where p.pronamespace = 'public'::regnamespace
      and r.rolname in ('anon', 'authenticated', 'service_role')
      and p.proname in (
        'submit_agent_receipt_json', 'reject_agent_receipt_file', 'list_agent_receipt_files',
        'recognize_import_file_automatically', 'set_email_import_recognition_mode',
        'register_drive_import_file', 'register_email_import_message',
        'authenticate_email_import_source', 'enqueue_manual_receipt_json',
        'add_email_import_file', 'ensure_email_import_batch', 'assert_email_import_limits',
        'email_import_source_bytes_last_day', 'email_import_source_bytes_stored',
        'submit_receipt_import_json',
        'finalize_receipt_import'
      )
      and has_function_privilege(r.rolname, p.oid, 'execute')
    order by 1, 2
  `);
  assert.deepEqual(
    allowed.map((row) => `${row.function.replace(/\(.*/, '')}:${row.role}`),
    [
      'authenticate_email_import_source:service_role',
      'finalize_receipt_import:service_role',
      'list_agent_receipt_files:service_role',
      'recognize_import_file_automatically:authenticated',
      'register_drive_import_file:service_role',
      'register_email_import_message:service_role',
      'reject_agent_receipt_file:service_role',
      'set_email_import_recognition_mode:authenticated',
      'submit_agent_receipt_json:service_role',
      'submit_receipt_import_json:authenticated',
    ],
  );

  // ── The switch: only the owner, only two values ───────────────────────────
  await expectFailure(
    asUser(OTHER, `select public.set_email_import_recognition_mode($1, 'automatic')`, [SOURCE]),
    /not found/,
  );
  await expectFailure(
    asUser(OWNER, `select public.set_email_import_recognition_mode($1, 'cheap')`, [SOURCE]),
    /Invalid recognition mode/,
  );
  await asUser(OWNER, `select public.set_email_import_recognition_mode($1, 'automatic')`, [SOURCE]);
  const automaticMail = await mailFile('automatic');
  await registerMail([automaticMail]);
  assert.equal((await fileRow(automaticMail.id)).status, 'queued');
  const automaticScan = await registerDrive('receipts', 'driveAutomatic', 'automatic scan');
  assert.equal((await fileRow(automaticScan.id)).status, 'queued');
  assert.deepEqual(
    (
      await rows(`select message ->> 'import_file_id' as id from pgmq.messages order by msg_id`)
    ).map((row) => row.id),
    [automaticMail.id, automaticScan.id],
  );
  assert.equal((await fileRow(replaced.id)).status, 'awaiting_agent', 'waiting files stay put');

  // ── Caps: imported and skipped documents apart, bytes a day and in total ──
  const usage = async () => {
    const [row] = await asService(
      `select messages_last_day, drive_receipts_last_day, drive_products_last_day, bytes_last_day,
              bytes_stored
       from public.authenticate_email_import_source($1)`,
      [sha256(token)],
    );
    return row;
  };
  const [counted] = await rows(`
    select
      (select count(*)::integer from public.email_import_messages
        where status = 'imported') as messages_last_day,
      (select count(*)::integer from public.drive_import_files
        where folder = 'receipts' and status = 'imported') as drive_receipts_last_day,
      (select count(*)::integer from public.drive_import_files
        where folder = 'products' and status = 'imported') as drive_products_last_day,
      ((select sum(original_size_bytes) from public.receipt_import_files where storage_path is not null)
        + (select sum(byte_size) from public.packaging_inbox_files))::bigint as bytes_last_day,
      (select sum((metadata ->> 'size')::bigint)::bigint from storage.objects) as bytes_stored
  `);
  assert.deepEqual(await usage(), counted);
  const addSkippedFiles = (folder, from, to) =>
    db.query(
      `insert into public.drive_import_files
         (id, source_id, folder, provider_file_id, revision, original_filename, byte_size, status, reason)
       select upper(left($2, 1)) || 'S' || lpad(n::text, 24, '0'), $1, $2, 'skipped' || n, 'r', 'x',
              0, 'skipped', 'unsupported_type'
       from generate_series($3::integer, $4::integer) as n`,
      [SOURCE, folder, from, to],
    );
  const skipFile = (folder, providerFileId) =>
    registerDrive(folder, providerFileId, providerFileId, { reason: 'unsupported_type' });

  // Hundreds of unsuitable old files and letters leave room for today's receipts.
  await addSkippedFiles('receipts', 1, 999);
  await db.query(
    `insert into public.email_import_messages (id, source_id, provider_message_id, status)
     select 'S' || lpad(n::text, 25, '0'), $1, 'skippedMail' || n, 'skipped'
     from generate_series(1, 300) as n`,
    [SOURCE],
  );
  assert.deepEqual(await usage(), counted);
  assert.equal((await registerDrive('receipts', 'driveToday', 'today')).stored, true);
  assert.equal((await registerMail([await mailFile('mail today')])).status, 'registered');
  assert.equal((await skipFile('receipts', 'driveSkip1000')).status, 'registered');
  await expectFailure(
    skipFile('receipts', 'driveSkip1001'),
    /rate limit exceeded: 1000 skipped documents a day/,
  );
  assert.equal((await registerDrive('receipts', 'driveToday2', 'today 2')).stored, true);

  await expectFailure(
    registerDrive('products', 'driveHuge', 'huge', { original_size_bytes: 314572800 }),
    /rate limit exceeded: 300 MiB a day/,
  );

  await db.query(
    `insert into public.drive_import_files
       (id, source_id, folder, provider_file_id, revision, original_filename, byte_size, status)
     select 'B' || lpad(n::text, 25, '0'), $1, 'receipts', 'bulk' || n, 'r', 'x', 0, 'imported'
     from generate_series(1, 100 - $2::integer) as n`,
    [SOURCE, (await usage()).drive_receipts_last_day],
  );
  await expectFailure(
    registerDrive('receipts', 'driveOver', 'over'),
    /rate limit exceeded: 100 documents a day/,
  );
  assert.equal((await registerDrive('products', 'driveStillFine', 'fine')).stored, true);
  await db.query(
    `insert into public.email_import_messages (id, source_id, provider_message_id, status)
     select 'L' || lpad(n::text, 25, '0'), $1, 'bulk' || n, 'imported'
     from generate_series(1, 100 - $2::integer) as n`,
    [SOURCE, (await usage()).messages_last_day],
  );
  await expectFailure(registerMail([await mailFile('over')]), /100 documents a day/);
  assert.equal((await registerMail([])).status, 'registered', 'a skipped letter still fits');

  // What another connection stores does not count; what this one stores does, even
  // without a row, until the object is gone.
  await storeObject('packaging', `inbox/${ULID('SRC2')}/x.pdf`, 524288000);
  assert.equal((await registerDrive('products', 'driveOwnSpace', 'own space')).stored, true);
  await storeObject('packaging', `inbox/${SOURCE}/orphan.pdf`, 524288000);
  await expectFailure(
    registerDrive('products', 'driveFull', 'full'),
    /rate limit exceeded: 500 MiB stored for this connection in total/,
  );
  assert.equal((await skipFile('products', 'driveSkipFull')).status, 'registered');
  await db.query(`delete from storage.objects where name = $1`, [`inbox/${SOURCE}/orphan.pdf`]);
  assert.equal((await registerDrive('products', 'driveFull', 'full')).stored, true);

  await asUser(OWNER, `select public.revoke_email_import_source($1)`, [SOURCE]);
  await expectFailure(registerDrive('receipts', 'driveRevoked', 'late'), /source unavailable/);

  console.log('agent intake SQL tests passed');
} finally {
  await db.close();
}
