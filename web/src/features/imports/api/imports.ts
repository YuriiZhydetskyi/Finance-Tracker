import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ulid, type ParsedReceipt } from '@finance-tracker/domain';
import { prepareFile } from '@/features/photo';
import { photoStorage } from '@/shared/lib/dependencies';
import { supabase } from '@/shared/lib/supabase-client';
import type { Json, Tables } from '@/shared/types/database.types';
import { summarizeImportProgress, type ImportProgressSummary } from './import-progress';

export type ImportBatch = Tables<'receipt_import_batches'>;
export type ImportFile = Tables<'receipt_import_files'>;
export type ImportAttempt = Tables<'receipt_import_attempts'>;
export type ImportBatchSummary = ImportBatch & { progress: ImportProgressSummary };
export type ImportOriginalFile = Pick<
  ImportFile,
  'id' | 'batch_id' | 'original_filename' | 'mime_type' | 'storage_path' | 'status'
>;
export type ImportUploadTarget = Pick<
  ImportFile,
  'id' | 'original_filename' | 'content_sha256' | 'storage_path'
>;
export type ResumeUploadsResult = { resumed: number; unmatched: number };

const FILE_STATUS_PAGE_SIZE = 1_000;
const ACTIVE_POLL_MS = 5_000;
// Files can wait for Claude for hours; nothing runs meanwhile.
const WAITING_POLL_MS = 60_000;
const UPLOAD_BASE_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_PER_MIB_MS = 20_000;
const UPLOAD_RETRY_DELAYS_MS = [1_000, 3_000];

export const importBatchesQueryKey = ['receipt-import-batches'] as const;
export const importBatchQueryKey = (id: string) => ['receipt-import-batches', id] as const;

export type ImportProgress = {
  completed: number;
  total: number;
  phase: 'preparing' | 'uploading';
};

type CreateInput = {
  files: File[];
  paidBy: string;
  onProgress?: (progress: ImportProgress) => void;
};

type CreateManualJsonInput = {
  receipts: ParsedReceipt[];
  paidBy: string;
};

export const MAX_MANUAL_JSON_BATCH_BYTES = 10 * 1024 * 1024;

type PreparedUpload = {
  id: string;
  file: File;
  blob: Blob;
  mimeType: string;
  sha256: string;
};

export function useImportBatches() {
  return useQuery({
    queryKey: importBatchesQueryKey,
    queryFn: async (): Promise<ImportBatchSummary[]> => {
      const { data: batches, error: batchesError } = await supabase
        .from('receipt_import_batches')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(30);
      if (batchesError) throw batchesError;
      if (batches.length === 0) return [];

      const files = await fetchImportFileStatuses(batches.map((batch) => batch.id));

      const filesByBatch = new Map<string, { status: string }[]>();
      for (const file of files) {
        const batchFiles = filesByBatch.get(file.batch_id) ?? [];
        batchFiles.push(file);
        filesByBatch.set(file.batch_id, batchFiles);
      }

      return batches.map((batch) => ({
        ...batch,
        progress: summarizeImportProgress(filesByBatch.get(batch.id) ?? []),
      }));
    },
    refetchInterval: (query) =>
      pollInterval(
        query.state.data?.some((batch) => batch.progress.active > 0),
        query.state.data?.some((batch) => batch.progress.waiting > 0),
      ),
  });
}

function pollInterval(active = false, waiting = false): number | false {
  if (active) return ACTIVE_POLL_MS;
  return waiting ? WAITING_POLL_MS : false;
}

async function fetchImportFileStatuses(
  batchIds: string[],
): Promise<{ batch_id: string; status: string }[]> {
  const files: { batch_id: string; status: string }[] = [];

  for (let from = 0; ; from += FILE_STATUS_PAGE_SIZE) {
    const { data, error } = await supabase
      .from('receipt_import_files')
      .select('batch_id, status, id')
      .in('batch_id', batchIds)
      .order('id')
      .range(from, from + FILE_STATUS_PAGE_SIZE - 1);
    if (error) throw error;
    files.push(...data.map(({ batch_id, status }) => ({ batch_id, status })));
    if (data.length < FILE_STATUS_PAGE_SIZE) return files;
  }
}

export function useImportBatch(id: string) {
  return useQuery({
    queryKey: importBatchQueryKey(id),
    queryFn: async (): Promise<{
      batch: ImportBatch;
      files: ImportFile[];
      attemptsByFile: Record<string, ImportAttempt[]>;
      canonicalFiles: Record<string, ImportOriginalFile>;
    }> => {
      const [batchResult, filesResult] = await Promise.all([
        supabase.from('receipt_import_batches').select('*').eq('id', id).single(),
        supabase.from('receipt_import_files').select('*').eq('batch_id', id).order('created_at'),
      ]);
      if (batchResult.error) throw batchResult.error;
      if (filesResult.error) throw filesResult.error;
      const attemptsByFile: Record<string, ImportAttempt[]> = {};
      const fileIds = filesResult.data.map((file) => file.id);
      if (fileIds.length > 0) {
        const { data: attempts, error: attemptsError } = await supabase
          .from('receipt_import_attempts')
          .select('*')
          .in('file_id', fileIds)
          .order('analysis_run', { ascending: false })
          .order('id', { ascending: true });
        if (attemptsError) throw attemptsError;
        for (const attempt of attempts) {
          (attemptsByFile[attempt.file_id] ??= []).push(attempt);
        }
      }
      // Duplicates are never uploaded; their original is the first file with the same hash.
      const canonicalFiles: Record<string, ImportOriginalFile> = {};
      const canonicalIds = [
        ...new Set(
          filesResult.data
            .map((file) => file.duplicate_of_file_id)
            .filter((canonicalId): canonicalId is string => canonicalId != null),
        ),
      ];
      if (canonicalIds.length > 0) {
        const { data: canonicals, error: canonicalError } = await supabase
          .from('receipt_import_files')
          .select('id, batch_id, original_filename, mime_type, storage_path, status')
          .in('id', canonicalIds);
        if (canonicalError) throw canonicalError;
        for (const canonical of canonicals) canonicalFiles[canonical.id] = canonical;
      }
      return { batch: batchResult.data, files: filesResult.data, attemptsByFile, canonicalFiles };
    },
    refetchInterval: (query) => {
      if (!query.state.data) return false;
      const { active, waiting } = summarizeImportProgress(query.state.data.files);
      return pollInterval(active > 0, waiting > 0);
    },
  });
}

export function useCreateImportBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ files, paidBy, onProgress }: CreateInput): Promise<string> => {
      if (files.length < 1 || files.length > 200) {
        throw new Error('Вибери від 1 до 200 файлів.');
      }
      if (!paidBy) throw new Error('Вибери платника.');

      let preparedCount = 0;
      const prepared = await mapLimit(files, 2, async (file): Promise<PreparedUpload> => {
        const result = await prepareFile(file);
        let sha256: string;
        try {
          sha256 = await hashBlob(result.blob);
        } finally {
          if (result.previewUrl) URL.revokeObjectURL(result.previewUrl);
        }
        preparedCount += 1;
        onProgress?.({ completed: preparedCount, total: files.length, phase: 'preparing' });
        return { id: ulid(), file, blob: result.blob, mimeType: result.mimeType, sha256 };
      });

      const batchId = ulid();
      const descriptors = prepared.map((entry) => ({
        id: entry.id,
        original_filename: entry.file.name || 'document',
        mime_type: entry.mimeType,
        original_size_bytes: entry.blob.size,
        content_sha256: entry.sha256,
      }));
      const { data: registrations, error: registerError } = await supabase.rpc(
        'create_receipt_import_batch',
        { p_batch_id: batchId, p_paid_by: paidBy, p_files: descriptors as unknown as Json },
      );
      if (registerError) throw registerError;

      const byId = new Map(prepared.map((entry) => [entry.id, entry]));
      const uploadable = (registrations ?? []).filter(
        (row) => row.status === 'uploading' && row.storage_path,
      );
      let uploadedCount = 0;
      await mapLimit(uploadable, 2, async (registration) => {
        const entry = byId.get(registration.id);
        if (!entry || !registration.storage_path) return;
        try {
          await uploadAndQueueImportFile(entry.blob, entry.id, registration.storage_path);
        } finally {
          uploadedCount += 1;
          onProgress?.({ completed: uploadedCount, total: uploadable.length, phase: 'uploading' });
        }
      });

      return batchId;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: importBatchesQueryKey });
    },
  });
}

/**
 * Starts a durable batch directly from already-structured receipts. There is
 * no Storage upload and no provider call; the worker still applies its final
 * arithmetic, currency, category and duplicate gates before persistence.
 */
export function useCreateManualJsonImportBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ receipts, paidBy }: CreateManualJsonInput): Promise<string> => {
      if (receipts.length < 1 || receipts.length > 200) {
        throw new Error('JSON має містити від 1 до 200 чеків.');
      }
      if (
        new TextEncoder().encode(JSON.stringify(receipts)).byteLength > MAX_MANUAL_JSON_BATCH_BYTES
      ) {
        throw new Error('JSON-батч не може перевищувати 10 МіБ.');
      }
      if (!paidBy) throw new Error('Вибери платника.');

      const batchId = ulid();
      const { error } = await supabase.rpc('create_manual_receipt_import_batch', {
        p_batch_id: batchId,
        p_paid_by: paidBy,
        p_receipts: receipts as unknown as Json,
      });
      if (error) throw error;
      return batchId;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: importBatchesQueryKey });
    },
  });
}

export function useRequeueImportFile(batchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      forceReceipt,
      skipDuplicate = false,
    }: {
      id: string;
      forceReceipt: boolean;
      skipDuplicate?: boolean | undefined;
    }) => {
      const { error } = await supabase.rpc('requeue_receipt_import_file', {
        p_file_id: id,
        p_force_receipt: forceReceipt,
        p_skip_duplicate_check: skipDuplicate,
      });
      if (error) throw error;
    },
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: importBatchQueryKey(batchId) }),
  });
}

/** Sends a file that waits for Claude to the paid API models instead. */
export function useRecognizeImportFileAutomatically(batchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('recognize_import_file_automatically', {
        p_file_id: id,
      });
      if (error) throw error;
    },
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: importBatchQueryKey(batchId) }),
  });
}

export function useDiscardImportFile(batchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: ImportFile) => {
      // Claude may have submitted the file a moment ago, and then the discard is
      // refused. The original must still exist in that case.
      const { error } = await supabase.rpc('discard_receipt_import_file', { p_file_id: file.id });
      if (error) throw error;
      if (file.storage_path) {
        await photoStorage.remove(file.storage_path).catch(() => undefined);
      }
    },
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: importBatchQueryKey(batchId) }),
  });
}

export function useResolveImportFile(batchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, receiptId }: { id: string; receiptId: string }) => {
      const { error } = await supabase.rpc('resolve_receipt_import_file', {
        p_file_id: id,
        p_receipt_id: receiptId,
      });
      if (error) throw error;
    },
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: importBatchQueryKey(batchId) }),
  });
}

export function useSubmitImportFileJson(batchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, json }: { id: string; json: unknown }) => {
      const { error } = await supabase.rpc('submit_receipt_import_json', {
        p_file_id: id,
        p_manual_json: json as Json,
      });
      if (error) throw error;
    },
    onSuccess: async () =>
      queryClient.invalidateQueries({ queryKey: importBatchQueryKey(batchId) }),
  });
}

/**
 * Resumes uploads that never reached Storage (tab closed, device asleep, network
 * drop). The user re-selects the files; each one is matched to its registered
 * row by content hash, so only the original bytes can fill a slot.
 */
export function useResumeImportUploads(batchId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      files,
      targets,
    }: {
      files: File[];
      targets: ImportUploadTarget[];
    }): Promise<ResumeUploadsResult> => {
      const targetsByHash = new Map(targets.map((target) => [target.content_sha256, target]));
      let resumed = 0;
      let unmatched = 0;
      await mapLimit(files, 2, async (file) => {
        let blob: Blob;
        let sha256: string;
        try {
          const prepared = await prepareFile(file);
          try {
            blob = prepared.blob;
            sha256 = await hashBlob(prepared.blob);
          } finally {
            if (prepared.previewUrl) URL.revokeObjectURL(prepared.previewUrl);
          }
        } catch {
          unmatched += 1;
          return;
        }
        const target = targetsByHash.get(sha256);
        if (!target?.storage_path) {
          unmatched += 1;
          return;
        }
        targetsByHash.delete(sha256);
        await uploadAndQueueImportFile(blob, target.id, target.storage_path);
        resumed += 1;
      });
      return { resumed, unmatched };
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: importBatchQueryKey(batchId) });
      await queryClient.invalidateQueries({ queryKey: importBatchesQueryKey });
    },
  });
}

/**
 * Upload errors are recorded on the file instead of thrown, so one bad file
 * never aborts the rest of the batch.
 */
async function uploadAndQueueImportFile(
  blob: Blob,
  fileId: string,
  storagePath: string,
): Promise<void> {
  try {
    await uploadWithRetry(blob, storagePath);
    const { error: queueError } = await supabase.rpc('queue_receipt_import_file', {
      p_file_id: fileId,
    });
    if (queueError) throw queueError;
  } catch (error) {
    await supabase.rpc('mark_receipt_import_upload_failed', {
      p_file_id: fileId,
      p_error_message: error instanceof Error ? error.message : 'Upload failed',
    });
  }
}

// A request that hangs without failing would otherwise hold one of the two
// upload slots forever and silently stall the rest of the batch.
async function uploadWithRetry(blob: Blob, storagePath: string): Promise<void> {
  const timeoutMs =
    UPLOAD_BASE_TIMEOUT_MS + (blob.size / (1024 * 1024)) * UPLOAD_TIMEOUT_PER_MIB_MS;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await withTimeout(photoStorage.uploadToPath(blob, storagePath), timeoutMs);
      return;
    } catch (error) {
      // A timed-out attempt may still land; the bytes are identical, so reuse them.
      if (error instanceof Error && /already exists|duplicate/i.test(error.message)) return;
      const delayMs = UPLOAD_RETRY_DELAYS_MS[attempt];
      if (delayMs === undefined) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Upload timed out')), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function hashBlob(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function mapLimit<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < values.length) {
      const index = next;
      next += 1;
      const value = values[index];
      if (value !== undefined) results[index] = await mapper(value, index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker));
  return results;
}
