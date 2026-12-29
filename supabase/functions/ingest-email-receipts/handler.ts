// HTTP handler for receipt emails and Drive files pushed by the owner's Apps
// Script. Runtime-portable: no Deno globals here (those live in index.ts and
// config.ts).
//
// The caller is authenticated by a per-user ingest token whose SHA-256 hash is
// the only copy the database keeps. The token can list which Gmail message ids
// and Drive files are new and register their documents; it cannot read anything
// back.

import { base64ToBytes, sha256Hex } from '../_shared/encoding.ts';
import { drivePending, ingestDriveFile } from './drive-ingest.ts';
import {
  type EmailDocument,
  MAX_RAW_EMAIL_BYTES,
  parseEmail,
  type ParsedEmail,
} from './email-document.ts';
import {
  assertWithinLimits,
  type EmailSource,
  type IngestDeps,
  isBefore,
  lookupInChunks,
  parseTimestamp,
  registerUploads,
  removeObjects,
  RequestError,
} from './ingest-source.ts';

export type { EmailSource, IngestDeps } from './ingest-source.ts';

const BUCKET = 'receipts';
// base64 grows the message by a third; the JSON envelope adds a little more.
const MAX_REQUEST_BYTES = Math.ceil((MAX_RAW_EMAIL_BYTES * 4) / 3) + 64 * 1024;
const MAX_PENDING_IDS = 500;
const TOKEN_PATTERN = /^Bearer (fte_[A-Za-z0-9_-]{43})$/;
const MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

type RegisteredFile = { id: string; status: string };
type Registration = { status: string; batch_id?: string | null; files?: RegisteredFile[] };

export function createHandler(
  deps: IngestDeps,
  parse: (raw: Uint8Array) => Promise<ParsedEmail> = parseEmail,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method !== 'POST') throw new RequestError(405, 'Method not allowed');
      const token = TOKEN_PATTERN.exec(request.headers.get('Authorization') ?? '')?.[1];
      if (!token) throw new RequestError(401, 'Unauthorized');
      const declaredLength = Number(request.headers.get('Content-Length') ?? '0');
      if (declaredLength > MAX_REQUEST_BYTES) throw new RequestError(413, 'Request too large');

      const source = await authenticate(deps, token);
      const body = await readJson(request);
      if (body.op === 'pending') return json(await pending(deps, source, body));
      if (body.op === 'ingest') return json(await ingest(deps, source, body, parse));
      if (body.op === 'drive_pending') return json(await drivePending(deps, source, body));
      if (body.op === 'ingest_drive_receipt') {
        return json(await ingestDriveFile(deps, source, 'receipts', body));
      }
      if (body.op === 'ingest_drive_product') {
        return json(await ingestDriveFile(deps, source, 'products', body));
      }
      throw new RequestError(400, 'Unknown op');
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      deps.log.error('ingest-email-receipts failed', error instanceof Error ? error.message : '');
      return json({ error: 'Internal error' }, 500);
    }
  };
}

async function authenticate(deps: IngestDeps, token: string): Promise<EmailSource> {
  const { data, error } = await deps.db.rpc('authenticate_email_import_source', {
    p_token_hash: await sha256Hex(token),
  });
  if (error) throw new Error('Source lookup failed');
  const source = (Array.isArray(data) ? data[0] : null) as EmailSource | null | undefined;
  if (!source) throw new RequestError(401, 'Unauthorized');
  return source;
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > MAX_REQUEST_BYTES) throw new RequestError(413, 'Request too large');
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Reported below as a client error.
  }
  throw new RequestError(400, 'Body must be a JSON object');
}

async function pending(
  deps: IngestDeps,
  source: EmailSource,
  body: Record<string, unknown>,
): Promise<{ wanted: string[] }> {
  const ids = body.message_ids;
  if (
    !Array.isArray(ids) ||
    ids.length > MAX_PENDING_IDS ||
    !ids.every((id) => typeof id === 'string' && MESSAGE_ID_PATTERN.test(id))
  ) {
    throw new RequestError(400, `message_ids must be up to ${String(MAX_PENDING_IDS)} Gmail ids`);
  }
  const unique = [...new Set(ids as string[])];
  const rows = await lookupInChunks<{ provider_message_id: string }>(unique, (chunk) =>
    deps.db
      .from('email_import_messages')
      .select('provider_message_id')
      .eq('source_id', source.id)
      .in('provider_message_id', chunk),
  );
  const known = new Set(rows.map((row) => row.provider_message_id));
  return { wanted: unique.filter((id) => !known.has(id)) };
}

async function ingest(
  deps: IngestDeps,
  source: EmailSource,
  body: Record<string, unknown>,
  parse: (raw: Uint8Array) => Promise<ParsedEmail>,
): Promise<Record<string, unknown>> {
  const messageId = body.message_id;
  if (typeof messageId !== 'string' || !MESSAGE_ID_PATTERN.test(messageId)) {
    throw new RequestError(400, 'message_id must be a Gmail message id');
  }
  if (typeof body.raw !== 'string' || body.raw.length === 0) {
    throw new RequestError(400, 'raw must be the base64url-encoded message');
  }
  let raw: Uint8Array;
  try {
    raw = base64ToBytes(body.raw);
  } catch {
    throw new RequestError(400, 'raw is not valid base64');
  }
  if (raw.byteLength > MAX_RAW_EMAIL_BYTES) throw new RequestError(413, 'Message too large');

  // A message the parser cannot read is recorded as skipped; otherwise the
  // script would resend it forever.
  const email = await parse(raw).catch(() => null);
  const receivedAt = parseTimestamp(body.internal_date) ?? email?.sentAt ?? null;
  const reason = email ? skipReason(source, email, receivedAt) : 'unparseable_email';
  const documents = reason || !email ? [] : email.documents;
  if (documents.length > 0) {
    const newBytes = documents.reduce((sum, document) => sum + document.bytes.byteLength, 0);
    assertWithinLimits(source, source.messages_last_day, newBytes);
  }
  const files = await uploadDocuments(deps, source, documents);

  const registration = (await registerUploads(
    deps,
    'register_email_import_message',
    {
      p_source_id: source.id,
      p_message: {
        id: deps.newId(),
        provider_message_id: messageId,
        received_at: receivedAt?.toISOString() ?? null,
        sender: email?.senderAddress ?? null,
        subject: email?.subject ?? null,
        reason,
      },
      p_batch_id: deps.newId(),
      p_files: files.map(({ descriptor }) => descriptor),
    },
    BUCKET,
    files.map(({ descriptor }) => descriptor.storage_path),
  )) as Registration;

  const queued = new Set(
    (registration.files ?? []).filter((file) => file.status === 'queued').map((file) => file.id),
  );
  await removeObjects(
    deps,
    BUCKET,
    files
      .filter(({ descriptor }) => !queued.has(descriptor.id))
      .map(({ descriptor }) => descriptor.storage_path),
  );
  deps.log.info('email registered', {
    message_id: messageId,
    status: registration.status,
    queued: queued.size,
    reason,
  });
  return {
    status: registration.status === 'known' ? 'known' : reason ? 'skipped' : 'imported',
    reason,
    queued: queued.size,
    duplicates: (registration.files ?? []).length - queued.size,
  };
}

function skipReason(
  source: EmailSource,
  email: ParsedEmail,
  receivedAt: Date | null,
): string | null {
  if (isBefore(receivedAt, source.import_after)) return 'before_import_after';
  // A Gmail filter matches the From header by substring, so a stranger's own
  // authenticated domain can land under the label too; both checks are needed.
  if (!senderDomainAllowed(email.senderAddress, source.allowed_sender_domains)) {
    return 'sender_not_allowed';
  }
  if (email.authentication !== 'pass') return `sender_not_authenticated:${email.authentication}`;
  if (email.documents.length === 0) return 'no_receipt_content';
  return null;
}

export function senderDomainAllowed(address: string | null, allowed: string[]): boolean {
  const domain = address?.split('@')[1]?.toLowerCase();
  if (!domain) return false;
  return allowed.some((entry) => domain === entry || domain.endsWith(`.${entry}`));
}

type UploadedFile = {
  descriptor: {
    id: string;
    original_filename: string;
    mime_type: EmailDocument['mimeType'];
    original_size_bytes: number;
    content_sha256: string;
    storage_path: string;
  };
};

async function uploadDocuments(
  deps: IngestDeps,
  source: EmailSource,
  documents: EmailDocument[],
): Promise<UploadedFile[]> {
  const uploaded: UploadedFile[] = [];
  try {
    for (const document of documents) {
      const id = deps.newId();
      const extension = document.mimeType === 'application/pdf' ? 'pdf' : 'txt';
      const storagePath = `${source.owner_email}/email/${source.id}/${id}.${extension}`;
      const { error } = await deps.db.storage.from(BUCKET).upload(storagePath, document.bytes, {
        contentType: document.mimeType,
        upsert: false,
      });
      if (error) throw new Error('Document upload failed');
      uploaded.push({
        descriptor: {
          id,
          original_filename: document.filename,
          mime_type: document.mimeType,
          original_size_bytes: document.bytes.byteLength,
          content_sha256: await sha256Hex(document.bytes),
          storage_path: storagePath,
        },
      });
    }
  } catch (error) {
    await removeObjects(
      deps,
      BUCKET,
      uploaded.map(({ descriptor }) => descriptor.storage_path),
    );
    throw error;
  }
  return uploaded;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
