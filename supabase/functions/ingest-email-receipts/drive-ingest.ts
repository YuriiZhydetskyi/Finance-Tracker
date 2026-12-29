// Files of the owner's two Drive folders: receipts go to the import queue,
// photos and PDFs of product labels to packaging_inbox_files.
//
// A Drive file has no sender to authenticate. The ingest token is the authority:
// whoever holds it could register a file anyway, and only the owner decides what
// lies in the folder.

import { base64ToBytes, sha256Hex } from '../_shared/encoding.ts';
import { detectFile, FILE_EXTENSIONS, type SupportedMimeType } from './file-type.ts';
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

export type DriveFolder = 'receipts' | 'products';

type FolderRules = {
  bucket: string;
  maxBytes: number;
  importedLastDay: (source: EmailSource) => number;
  storagePath: (source: EmailSource, fileName: string) => string;
};

const FOLDERS: Record<DriveFolder, FolderRules> = {
  receipts: {
    bucket: 'receipts',
    maxBytes: 10 * 1024 * 1024,
    importedLastDay: (source) => source.drive_receipts_last_day,
    storagePath: (source, fileName) => `${source.owner_email}/drive/${source.id}/${fileName}`,
  },
  products: {
    bucket: 'packaging',
    maxBytes: 15 * 1024 * 1024,
    importedLastDay: (source) => source.drive_products_last_day,
    storagePath: (source, fileName) => `inbox/${source.id}/${fileName}`,
  },
};

const MAX_PENDING_FILES = 500;
const MAX_FILENAME_LENGTH = 255;
const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const REVISION_PATTERN = /^[\x21-\x7e]{1,128}$/;

type DriveFile = {
  id: string;
  revision: string;
  name: string;
  createdAt: Date | null;
  byteSize: number;
  content: string | null;
};
type Document = { bytes: Uint8Array<ArrayBuffer>; mimeType: SupportedMimeType };
type Registration = { status?: string; stored?: boolean; reason?: string | null };

/**
 * Files older than the connection are answered here, from the listing alone. They
 * are not logged, so a folder full of old scans costs neither an upload nor a row.
 */
export async function drivePending(
  deps: IngestDeps,
  source: EmailSource,
  body: Record<string, unknown>,
): Promise<{ wanted: string[]; before_import_after: number }> {
  const { folder, files } = body;
  if (folder !== 'receipts' && folder !== 'products') {
    throw new RequestError(400, 'folder must be receipts or products');
  }
  if (!Array.isArray(files) || files.length > MAX_PENDING_FILES || !files.every(isFileVersion)) {
    throw new RequestError(
      400,
      `files must be up to ${String(MAX_PENDING_FILES)} Drive ids with revisions`,
    );
  }
  const current = files.filter(
    (file) => !isBefore(parseTimestamp(file.created_at), source.import_after),
  );
  const known = await lookupInChunks<{ provider_file_id: string; revision: string }>(
    [...new Set(current.map((file) => file.id))],
    (chunk) =>
      deps.db
        .from('drive_import_files')
        .select('provider_file_id, revision')
        .eq('source_id', source.id)
        .eq('folder', folder)
        .in('provider_file_id', chunk),
  );
  const knownVersions = new Set(known.map((row) => versionKey(row.provider_file_id, row.revision)));
  return {
    wanted: current
      .filter((file) => !knownVersions.has(versionKey(file.id, file.revision)))
      .map((file) => file.id),
    before_import_after: files.length - current.length,
  };
}

export async function ingestDriveFile(
  deps: IngestDeps,
  source: EmailSource,
  folder: DriveFolder,
  body: Record<string, unknown>,
): Promise<{ status: string; reason: string | null }> {
  const file = readDriveFile(body);
  const rules = FOLDERS[folder];
  const read = readDocument(file, source, rules);
  const document = 'document' in read ? read.document : null;
  const contentSha256 = document ? await sha256Hex(document.bytes) : null;
  const id = deps.newId();
  const path = document
    ? rules.storagePath(source, `${id}.${FILE_EXTENSIONS[document.mimeType]}`)
    : null;
  if (document && path) {
    assertWithinLimits(source, rules.importedLastDay(source), document.bytes.byteLength);
    const { error } = await deps.db.storage.from(rules.bucket).upload(path, document.bytes, {
      contentType: document.mimeType,
      upsert: false,
    });
    if (error) throw new Error('Document upload failed');
  }

  const registration = (await registerUploads(
    deps,
    'register_drive_import_file',
    {
      p_source_id: source.id,
      p_folder: folder,
      p_file: {
        log_id: deps.newId(),
        id,
        provider_file_id: file.id,
        revision: file.revision,
        original_filename: file.name,
        file_created_at: file.createdAt?.toISOString() ?? null,
        mime_type: document?.mimeType ?? null,
        original_size_bytes: document?.bytes.byteLength ?? file.byteSize,
        content_sha256: contentSha256,
        storage_path: path,
        reason: 'reason' in read ? read.reason : null,
      },
      p_batch_id: deps.newId(),
    },
    rules.bucket,
    path ? [path] : [],
  )) as Registration;
  if (path && !registration.stored) await removeObjects(deps, rules.bucket, [path]);

  const reason = registration.reason ?? null;
  const status =
    registration.status === 'known'
      ? 'known'
      : reason
        ? 'skipped'
        : registration.stored
          ? 'imported'
          : 'duplicate';
  deps.log.info('drive file registered', { folder, file_id: file.id, status, reason });
  return { status, reason };
}

function readDocument(
  file: DriveFile,
  source: EmailSource,
  rules: FolderRules,
): { document: Document } | { reason: string } {
  if (isBefore(file.createdAt, source.import_after)) return { reason: 'before_import_after' };
  if (file.byteSize > rules.maxBytes) return { reason: 'file_too_large' };
  if (file.content === null) throw new RequestError(400, 'content is required');
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = base64ToBytes(file.content);
  } catch {
    throw new RequestError(400, 'content is not valid base64');
  }
  if (bytes.byteLength > rules.maxBytes) return { reason: 'file_too_large' };
  const detected = detectFile(bytes);
  if (detected.kind === 'unsupported') {
    return { reason: detected.name ? `unsupported_type:${detected.name}` : 'unsupported_type' };
  }
  return { document: { bytes, mimeType: detected.mimeType } };
}

function readDriveFile(body: Record<string, unknown>): DriveFile {
  if (!isFileVersion({ id: body.file_id, revision: body.revision })) {
    throw new RequestError(400, 'file_id and revision must identify a Drive file version');
  }
  const byteSize = body.byte_size;
  if (typeof byteSize !== 'number' || !Number.isSafeInteger(byteSize) || byteSize < 0) {
    throw new RequestError(400, 'byte_size must be the file size in bytes');
  }
  return {
    id: body.file_id as string,
    revision: body.revision as string,
    name:
      (typeof body.name === 'string' && body.name.trim().slice(0, MAX_FILENAME_LENGTH)) ||
      'document',
    createdAt: parseTimestamp(body.created_at),
    byteSize,
    content: typeof body.content === 'string' && body.content !== '' ? body.content : null,
  };
}

function isFileVersion(
  value: unknown,
): value is { id: string; revision: string; created_at?: unknown } {
  if (!value || typeof value !== 'object') return false;
  const { id, revision } = value as Record<string, unknown>;
  return (
    typeof id === 'string' &&
    FILE_ID_PATTERN.test(id) &&
    typeof revision === 'string' &&
    REVISION_PATTERN.test(revision)
  );
}

function versionKey(fileId: string, revision: string): string {
  return `${fileId} ${revision}`;
}
