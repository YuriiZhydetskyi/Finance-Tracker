// A PGlite database built from every committed migration, in order, up to the one
// under test. Only the Supabase-only extensions are stubbed: pgmq (as a plain
// table that behaves like a queue), pg_cron, pg_net, vault, auth and storage.

import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';

const MIGRATIONS_URL = new URL('../../supabase/migrations/', import.meta.url);

// One-off repairs of production rows; each one asserts that those rows exist.
const DATA_REPAIRS = new Set([
  '20260831213814_repair_legacy_duplicate_receipts.sql',
  '20260901212132_resolve_verified_receipt_duplicates.sql',
  '20260908083827_product_taxonomy_historical_backfill.sql',
]);

/** Applies every migration that sorts before `migration`. */
export async function createDatabaseBefore(migration) {
  const db = new PGlite({ extensions: { pgcrypto, unaccent } });
  await db.exec(`
    create schema auth;
    create schema cron;
    create schema extensions;
    create schema net;
    create schema pgmq;
    create schema storage;
    create schema vault;
    create role anon;
    create role authenticated;
    create role service_role;

    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb
    $$;
    create table storage.buckets (
      id text primary key, name text, public boolean, file_size_limit bigint,
      allowed_mime_types text[]
    );
    create table storage.objects (bucket_id text not null, name text not null);
    create table vault.decrypted_secrets (name text, decrypted_secret text);
    create table cron.job (jobid bigserial, jobname text);
    create function cron.schedule(text, text, text) returns bigint language sql as $$
      insert into cron.job (jobname) values ($1) returning jobid
    $$;
    create function cron.unschedule(bigint) returns boolean language sql as $$
      delete from cron.job where jobid = $1;
      select true
    $$;

    create table pgmq.messages (msg_id bigserial primary key, message jsonb not null);
    create type pgmq.message_record as (msg_id bigint, read_ct integer, message jsonb);
    create function pgmq.create(text) returns void language sql as $$ select $$;
    create function pgmq.send(text, jsonb) returns setof bigint language sql as $$
      insert into pgmq.messages (message) values ($2) returning msg_id
    $$;
    create function pgmq.read(text, integer, integer) returns setof pgmq.message_record
    language sql as $$
      select msg_id, 1, message from pgmq.messages order by msg_id limit $3
    $$;
    create function pgmq.archive(text, bigint) returns boolean language sql as $$
      delete from pgmq.messages where msg_id = $2;
      select true
    $$;
    create function pgmq.set_vt(text, bigint, integer) returns void language sql as $$ select $$;

    -- What Supabase grants by default; migrations then revoke what they want closed.
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  const files = (await readdir(MIGRATIONS_URL)).filter(
    (file) => file.endsWith('.sql') && file < migration && !DATA_REPAIRS.has(file),
  );
  for (const file of files.sort()) await applyMigration(db, file);
  return db;
}

export async function applyMigration(db, file) {
  const sql = (await readFile(new URL(file, MIGRATIONS_URL), 'utf8'))
    .replaceAll('\r\n', '\n')
    .replace(/create extension if not exists (pgmq|pg_cron|pg_net|supabase_vault)\b[^;]*;/g, '');
  await db.exec(sql);
}
