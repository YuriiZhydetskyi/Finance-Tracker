import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useCategoryNames } from '@/features/categories';
import { ManualJsonImportDialog } from '@/features/photo';
import { useProductNameEntries } from '@/features/products';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import {
  useDiscardImportFile,
  useImportBatch,
  useRecognizeImportFileAutomatically,
  useRequeueImportFile,
  useResolveImportFile,
  useSubmitImportFileJson,
  type ImportAttempt,
  type ImportFile,
  type ImportOriginalFile,
} from '../api/imports';
import { summarizeImportProgress } from '../api/import-progress';
import { ImportFilePreview } from './ImportFilePreview';
import { ImportUploadResume } from './ImportUploadResume';

const STATUS_LABELS: Record<string, string> = {
  uploading: 'завантаження',
  awaiting_agent: 'Чекає на Claude',
  queued: 'у черзі',
  processing: 'аналізується',
  saved: 'збережено',
  needs_review: 'потрібна перевірка',
  duplicate: 'дублікат файлу',
  upload_failed: 'помилка завантаження',
  discarded: 'відхилено',
};

export function ImportBatchDetail({ id }: { id: string }) {
  const query = useImportBatch(id);
  const requeue = useRequeueImportFile(id);
  const discard = useDiscardImportFile(id);
  const recognize = useRecognizeImportFileAutomatically(id);
  const resolve = useResolveImportFile(id);
  const submitJson = useSubmitImportFileJson(id);
  const categoryNames = useCategoryNames();
  const productList = useProductNameEntries();
  if (query.isLoading) return <p className="text-sm text-slate-500">Завантажую батч…</p>;
  if (query.isError)
    return <ErrorDetails error={query.error} label="Не вдалося завантажити батч" />;
  if (!query.data) return null;

  const { batch, files, attemptsByFile, canonicalFiles } = query.data;
  const progress = summarizeImportProgress(files);
  const exceptions = files.filter((file) =>
    ['needs_review', 'duplicate', 'upload_failed'].includes(file.status),
  );
  const waiting = files.filter((file) => file.status === 'awaiting_agent');
  const pendingUploads = files.filter(
    (file) => (file.status === 'uploading' || file.status === 'upload_failed') && file.storage_path,
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Масовий імпорт</h1>
        <p className="text-sm text-slate-600">
          {files.length} документів · платник {batch.paid_by}
        </p>
      </div>
      <div className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-700">
        <p role="status" aria-live="polite" className="font-medium text-slate-900">
          Завершено: {progress.completed} із {progress.total} документів
        </p>
        <p className="mt-1">
          Збережено: {progress.saved} · у роботі: {progress.active}
          {progress.waiting > 0 && ` · чекають на Claude: ${String(progress.waiting)}`} · винятків:{' '}
          {progress.exceptions} · відхилено: {progress.discarded}
        </p>
        {pendingUploads.length > 0 ? (
          <p className="mt-1 text-slate-500">
            Частина файлів ще не завантажена — вони не обробляться, доки не дійдуть до сховища.
          </p>
        ) : progress.active > 0 ? (
          <p className="mt-1 text-slate-500">
            Обробка триває у фоні. Цю вкладку вже можна закрити.
          </p>
        ) : progress.waiting > 0 ? (
          <p className="mt-1 text-slate-500">
            Документи збережено. Claude розпізнає їх під час свого наступного запуску.
          </p>
        ) : (
          <p className="mt-1 text-slate-500">Фонова обробка завершена.</p>
        )}
      </div>

      <ImportUploadResume batchId={id} targets={pendingUploads} />

      {waiting.length > 0 && (
        <section className="space-y-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900">Чекає на Claude</h2>
            <p className="text-sm text-slate-600">
              Claude читає ці документи за твоєю підпискою, без оплати за API. Якщо чек потрібен
              зараз, його можна надіслати моделям Gemini та Anthropic: кожне таке розпізнавання
              оплачується окремо, за тарифами API.
            </p>
          </div>
          {(recognize.isError || discard.isError) && (
            <ErrorDetails
              error={recognize.error ?? discard.error}
              label="Не вдалося. Можливо, Claude щойно взяв цей файл: онови сторінку"
            />
          )}
          {waiting.map((file) => (
            <article
              key={file.id}
              aria-label={file.original_filename}
              className="space-y-2 rounded-md border border-sky-200 bg-sky-50 p-4"
            >
              <h3 className="font-medium text-slate-900">{file.original_filename}</h3>
              <ImportFilePreview file={file} />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={recognize.isPending || discard.isPending}
                  onClick={() => recognize.mutate(file.id)}
                >
                  Розпізнати зараз через платний API
                </Button>
                <Button
                  variant="ghost"
                  disabled={recognize.isPending || discard.isPending}
                  onClick={() => discard.mutate(file)}
                >
                  Відхилити
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}

      {exceptions.length === 0 ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          Немає документів, які потребують твоєї уваги.
        </div>
      ) : (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">Потрібна увага</h2>
          {exceptions.map((file) => (
            <ExceptionCard
              key={file.id}
              file={file}
              attempts={attemptsByFile[file.id] ?? []}
              canonical={canonicalOf(file, canonicalFiles)}
              categories={categoryNames}
              products={productList}
              busy={
                requeue.isPending || discard.isPending || resolve.isPending || submitJson.isPending
              }
              onRequeue={(forceReceipt, skipDuplicate) =>
                requeue.mutate({ id: file.id, forceReceipt, skipDuplicate })
              }
              onResolve={
                file.duplicate_receipt_id
                  ? () => resolve.mutate({ id: file.id, receiptId: file.duplicate_receipt_id! })
                  : undefined
              }
              onSubmitJson={(json) => submitJson.mutateAsync({ id: file.id, json })}
              onDiscard={() => discard.mutate(file)}
            />
          ))}
        </section>
      )}

      <details className="rounded-md border border-slate-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-medium text-slate-800">Усі файли</summary>
        <ul className="mt-3 space-y-2 text-sm text-slate-600">
          {files.map((file) => (
            <li key={file.id} className="rounded border border-slate-100 p-2">
              <details>
                <summary className="flex cursor-pointer justify-between gap-3">
                  <span className="truncate">{file.original_filename}</span>
                  <span className="shrink-0">{STATUS_LABELS[file.status] ?? file.status}</span>
                </summary>
                <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
                  <ImportOriginal file={file} canonical={canonicalOf(file, canonicalFiles)} />
                  <AttemptHistory attempts={attemptsByFile[file.id] ?? []} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function canonicalOf(
  file: ImportFile,
  canonicalFiles: Record<string, ImportOriginalFile>,
): ImportOriginalFile | undefined {
  if (file.storage_path || !file.duplicate_of_file_id) return undefined;
  return canonicalFiles[file.duplicate_of_file_id];
}

// A duplicate is never uploaded; it shares the bytes of the first file with the
// same hash, so show that file's original instead of "unavailable".
function ImportOriginal({
  file,
  canonical,
}: {
  file: ImportFile;
  canonical: ImportOriginalFile | undefined;
}) {
  if (!canonical) return <ImportFilePreview file={file} />;
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-600">
        Той самий файл, що й{' '}
        <Link to="/imports/$id" params={{ id: canonical.batch_id }} className="underline">
          {canonical.original_filename}
        </Link>
        .
      </p>
      <ImportFilePreview
        file={canonical.status === 'discarded' ? { ...canonical, storage_path: null } : canonical}
      />
    </div>
  );
}

function ExceptionCard({
  file,
  attempts,
  canonical,
  categories,
  products,
  busy,
  onRequeue,
  onResolve,
  onSubmitJson,
  onDiscard,
}: {
  file: ImportFile;
  attempts: ImportAttempt[];
  canonical: ImportOriginalFile | undefined;
  categories: string[];
  products: { name: string }[];
  busy: boolean;
  onRequeue: (forceReceipt: boolean, skipDuplicate?: boolean) => void;
  onResolve?: (() => void) | undefined;
  onSubmitJson: (json: unknown) => Promise<unknown>;
  onDiscard: () => void;
}) {
  const [jsonDialogOpen, setJsonDialogOpen] = useState(false);
  const canRetry = file.status === 'needs_review' && file.exception_kind !== 'possible_duplicate';
  // Documents that arrive by themselves are read by Claude; a retry here is the paid way.
  const retryCost = file.email_message_id || file.drive_file_id ? ' (платний API)' : '';
  const expectedTotalOrig = readJsonNumber(file.parsed_json, 'total_orig');
  const expectedArticleCount = readJsonInteger(file.parsed_json, 'article_count');
  const referenceSummary = [
    expectedTotalOrig == null ? null : 'підсумок ' + expectedTotalOrig.toFixed(2),
    expectedArticleCount == null ? null : 'article_count ' + String(expectedArticleCount),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <article className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-medium text-slate-900">{file.original_filename}</h3>
          <p className="text-sm text-slate-700">{STATUS_LABELS[file.status] ?? file.status}</p>
        </div>
        {file.duplicate_receipt_id && (
          <Link
            to="/edit/$id"
            params={{ id: file.duplicate_receipt_id }}
            className="text-sm text-slate-700 underline"
          >
            Відкрити схожий чек
          </Link>
        )}
      </div>
      {file.error_message && <p className="text-sm text-slate-700">{file.error_message}</p>}
      <ImportOriginal file={file} canonical={canonical} />
      <AttemptHistory attempts={attempts} />
      {file.parsed_json && (
        <details>
          <summary className="cursor-pointer text-xs text-slate-600 underline">
            Показати розпізнані дані
          </summary>
          <pre className="mt-2 max-h-64 overflow-auto rounded bg-white p-2 text-xs">
            {JSON.stringify(file.parsed_json, null, 2)}
          </pre>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        {file.exception_kind === 'possible_duplicate' && onResolve && (
          <>
            <Button variant="secondary" disabled={busy} onClick={onResolve}>
              Це той самий чек
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => onRequeue(true, true)}>
              Це інший чек — зберегти
            </Button>
          </>
        )}
        {canRetry && (
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setJsonDialogOpen(true)}>
              Вставити виправлений JSON
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => onRequeue(file.document_kind !== 'receipt')}
            >
              {(file.document_kind !== 'receipt' ? 'Це чек — повторити' : 'Повторити аналіз') +
                retryCost}
            </Button>
          </>
        )}
        {file.status === 'upload_failed' && (
          <Link to="/imports" className="self-center text-sm text-slate-700 underline">
            Вибрати файл знову
          </Link>
        )}
        <Button variant="ghost" disabled={busy} onClick={onDiscard}>
          Відхилити
        </Button>
      </div>
      <ManualJsonImportDialog
        open={jsonDialogOpen}
        categories={categories}
        products={products}
        title={'Виправлений JSON · ' + file.original_filename}
        description={
          referenceSummary
            ? 'Звір із PDF кожний рядок. Попередній аналіз: ' + referenceSummary + '.'
            : 'Звір із PDF кожний рядок. Після надсилання воркер повторить усі перевірки.'
        }
        submitLabel="Перевірити й надіслати"
        singleReceipt
        initialJson={file.manual_json}
        validationOptions={{
          requireEvidence: true,
          requireSavableReceipt: true,
          expectedTotalOrig,
          expectedArticleCount,
        }}
        onClose={() => setJsonDialogOpen(false)}
        onImported={async (_receipts, candidates) => {
          const candidate = candidates[0];
          if (candidate === undefined) throw new Error('JSON не містить чека.');
          await onSubmitJson(candidate);
        }}
      />
    </article>
  );
}

function readJsonNumber(value: unknown, key: string): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;
}

function readJsonInteger(value: unknown, key: string): number | null {
  const candidate = readJsonNumber(value, key);
  return candidate != null && Number.isInteger(candidate) && candidate >= 0 ? candidate : null;
}

const ATTEMPT_STAGE_LABELS: Record<string, string> = {
  primary_parse: 'Первинне розпізнавання',
  fallback_parse: 'Резервне розпізнавання',
  independent_check: 'Незалежна перевірка',
  manual_json: 'Вставлений JSON',
  worker: 'Обробка та збереження',
};

const ATTEMPT_STATUS_LABELS: Record<string, string> = {
  started: 'виконується або обірвалося без завершення',
  succeeded: 'завершено',
  accepted: 'результат прийнято',
  rejected: 'результат відхилено',
  failed: 'помилка',
};

const DIAGNOSIS_LABELS: Record<string, string> = {
  tax_class_as_quantity: 'VAT-клас було прочитано як кількість',
  missing_repeated_row: 'первинний аналіз пропустив повторний рядок',
  missing_discount: 'первинний аналіз пропустив знижку або повернення',
  corrected_items: 'незалежна перевірка уточнила позиції',
  secondary_not_receipt: 'незалежна модель не підтвердила чек',
  printed_total_disagreement: 'моделі прочитали різні підсумки',
  metadata_disagreement: 'моделі не погодилися щодо реквізитів',
  secondary_arithmetic_mismatch: 'повторна арифметика теж не збіглася',
  unresolved_repeated_row_candidate: 'можливо пропущено ще один повторний рядок',
  secondary_evidence_invalid: 'незалежному результату бракує доказів',
  misattached_multiplier: 'multiplier було переприв’язано до правильного сусіднього товару',
  long_receipt_chunk_in_progress: 'довгий чек обробляється частинами',
  long_receipt_chunk_complete: 'отримано фінальну частину довгого чека',
  long_receipt_chunk_limit: 'довгий чек не вмістився у дозволену кількість частин',
  independent_check_required: 'результат очікує незалежної перевірки',
  incomplete_response: 'відповідь моделі обірвалася',
  missing_output: 'модель не повернула структурованих даних',
  invalid_json: 'модель повернула невалідні дані',
};

function attemptStageLabel(attempt: ImportAttempt): string {
  const { settings } = attempt;
  const submittedByAgent =
    settings !== null &&
    typeof settings === 'object' &&
    !Array.isArray(settings) &&
    settings.source === 'agent_submission';
  if (attempt.stage === 'manual_json' && submittedByAgent) return 'JSON від Claude';
  return ATTEMPT_STAGE_LABELS[attempt.stage] ?? attempt.stage;
}

function AttemptHistory({ attempts }: { attempts: ImportAttempt[] }) {
  if (attempts.length === 0) {
    return <p className="text-xs text-slate-500">Для цього файла ще немає журналу аналізу.</p>;
  }
  const runs = groupAttemptsByRun(attempts);
  return (
    <details>
      <summary className="cursor-pointer text-xs text-slate-600 underline">
        Історія аналізу ({attempts.length})
      </summary>
      <div className="mt-2 space-y-3">
        {[...runs.entries()].map(([run, runAttempts]) => (
          <section key={run} className="rounded border border-slate-200 bg-white p-3">
            <h4 className="text-xs font-semibold text-slate-800">Запуск {run}</h4>
            <ol className="mt-2 space-y-2">
              {runAttempts.map((attempt) => (
                <li key={attempt.id} className="text-xs text-slate-700">
                  <p className="font-medium text-slate-900">
                    {attemptStageLabel(attempt)} —{' '}
                    {ATTEMPT_STATUS_LABELS[attempt.status] ?? attempt.status}
                  </p>
                  {(attempt.provider != null || attempt.model != null) && (
                    <p>
                      {attempt.provider ?? 'provider'}
                      {attempt.model ? ` · ${attempt.model}` : ''}
                      {attempt.stop_reason ? ` · stop: ${attempt.stop_reason}` : ''}
                    </p>
                  )}
                  {(attempt.input_tokens != null || attempt.output_tokens != null) && (
                    <p>
                      Токени: вхід {attempt.input_tokens ?? '—'} · вихід{' '}
                      {attempt.output_tokens ?? '—'}
                    </p>
                  )}
                  {attempt.printed_total != null && (
                    <p>
                      Надруковано: {formatAmount(attempt.printed_total)} · позиції:{' '}
                      {formatAmount(attempt.computed_total)} · різниця:{' '}
                      {formatAmount(attempt.difference)}
                    </p>
                  )}
                  {attempt.diagnosis_code && (
                    <p>
                      Причина: {DIAGNOSIS_LABELS[attempt.diagnosis_code] ?? attempt.diagnosis_code}
                    </p>
                  )}
                  {attempt.public_message && <p>{attempt.public_message}</p>}
                  <p className="text-slate-500">
                    {new Date(attempt.started_at).toLocaleString('uk-UA')}
                    {attempt.duration_ms != null
                      ? ` · ${(attempt.duration_ms / 1000).toFixed(1)} с`
                      : ''}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </details>
  );
}

function formatAmount(value: number | null): string {
  return value == null ? '—' : value.toFixed(2);
}

function groupAttemptsByRun(attempts: ImportAttempt[]): Map<number, ImportAttempt[]> {
  const runs = new Map<number, ImportAttempt[]>();
  for (const attempt of attempts) {
    const entries = runs.get(attempt.analysis_run) ?? [];
    entries.push(attempt);
    runs.set(attempt.analysis_run, entries);
  }
  return runs;
}
