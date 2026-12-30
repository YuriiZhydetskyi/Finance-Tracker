import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ImportAttempt, ImportFile } from '../api/imports';
import { ImportBatchDetail } from './ImportBatchDetail';

const { discardMock, recognizeMock, state } = vi.hoisted(() => ({
  discardMock: vi.fn(),
  recognizeMock: vi.fn(),
  state: { files: [] as ImportFile[], attempts: [] as ImportAttempt[] },
}));

vi.mock('@/shared/lib/dependencies', () => ({ photoStorage: { getSignedUrl: vi.fn() } }));
vi.mock('@/features/categories', () => ({ useCategoryNames: () => [] }));
vi.mock('@/features/products', () => ({ useProductNameEntries: () => [] }));
vi.mock('../api/imports', () => {
  const idle = { isPending: false, isError: false, error: null };
  return {
    useImportBatch: () => ({
      isLoading: false,
      isError: false,
      data: {
        batch: { id: 'batch-1', paid_by: 'payer@example.com', status: 'processing' },
        files: state.files,
        canonicalFiles: {},
        attemptsByFile: { 'file-1': state.attempts },
      },
    }),
    useRequeueImportFile: () => ({ ...idle, mutate: vi.fn() }),
    useDiscardImportFile: () => ({ ...idle, mutate: discardMock }),
    useRecognizeImportFileAutomatically: () => ({ ...idle, mutate: recognizeMock }),
    useResolveImportFile: () => ({ ...idle, mutate: vi.fn() }),
    useSubmitImportFileJson: () => ({ ...idle, mutateAsync: vi.fn() }),
    useResumeImportUploads: () => ({ ...idle, mutateAsync: vi.fn() }),
  };
});

const FILE: ImportFile = {
  id: 'file-1',
  batch_id: 'batch-1',
  status: 'awaiting_agent',
  original_filename: 'Scan.pdf',
  mime_type: 'application/pdf',
  storage_path: 'payer@example.com/drive/source/file-1.pdf',
  agent_submitted_at: null,
  attempts: 0,
  content_sha256: 'abc',
  created_at: '2026-12-29T10:00:00Z',
  updated_at: '2026-12-29T10:00:00Z',
  document_kind: null,
  drive_file_id: 'drive-1',
  duplicate_of_file_id: null,
  duplicate_receipt_id: null,
  email_message_id: null,
  error_message: null,
  exception_kind: null,
  force_receipt: false,
  manual_json: null,
  original_size_bytes: 100,
  parsed_json: null,
  processed_at: null,
  receipt_id: null,
  skip_duplicate_check: false,
};

beforeEach(() => {
  state.files = [FILE];
  state.attempts = [];
  discardMock.mockReset();
  recognizeMock.mockReset();
});

describe('files that wait for Claude', () => {
  it('counts them apart from the work in progress', () => {
    render(<ImportBatchDetail id="batch-1" />);

    expect(screen.getByRole('heading', { name: 'Чекає на Claude' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Завершено: 0 із 1 документів');
    expect(
      screen.getByText(/у роботі: 0 · чекають на Claude: 1 · винятків: 0/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Фонова обробка завершена.')).not.toBeInTheDocument();
  });

  it('says that immediate recognition is paid, and starts it only on a click', async () => {
    const user = userEvent.setup();
    render(<ImportBatchDetail id="batch-1" />);

    const card = screen.getByRole('article', { name: 'Scan.pdf' });
    expect(screen.getByText(/оплачується окремо, за тарифами API/)).toBeInTheDocument();
    expect(recognizeMock).not.toHaveBeenCalled();
    await user.click(
      within(card).getByRole('button', { name: 'Розпізнати зараз через платний API' }),
    );
    expect(recognizeMock).toHaveBeenCalledWith('file-1');
  });

  it('lets the owner discard one', async () => {
    const user = userEvent.setup();
    render(<ImportBatchDetail id="batch-1" />);
    await user.click(screen.getByRole('button', { name: 'Відхилити' }));
    expect(discardMock).toHaveBeenCalledWith(FILE);
  });

  it('marks a retry of an automatic document as paid', () => {
    state.files = [{ ...FILE, status: 'needs_review', document_kind: 'receipt' }];
    render(<ImportBatchDetail id="batch-1" />);
    expect(
      screen.getByRole('button', { name: 'Повторити аналіз (платний API)' }),
    ).toBeInTheDocument();
  });

  it('names Claude as the author of a submitted JSON', async () => {
    state.files = [{ ...FILE, status: 'saved' }];
    state.attempts = [
      {
        id: 1,
        file_id: 'file-1',
        queue_message_id: 1,
        analysis_run: 1,
        delivery_attempt: 1,
        stage: 'manual_json',
        provider: null,
        model: null,
        status: 'accepted',
        settings: { source: 'agent_submission' },
        started_at: '2026-12-29T11:00:00Z',
        finished_at: '2026-12-29T11:00:01Z',
        duration_ms: 1000,
        printed_total: null,
        computed_total: null,
        difference: null,
        diagnosis_code: null,
        public_message: null,
        details: null,
        result_json: null,
        provider_request_id: null,
        stop_reason: null,
        input_tokens: null,
        output_tokens: null,
        created_at: '2026-12-29T11:00:00Z',
      },
    ];
    const user = userEvent.setup();
    render(<ImportBatchDetail id="batch-1" />);
    await user.click(screen.getByText('Усі файли'));
    await user.click(screen.getByText('Scan.pdf'));
    await user.click(screen.getByText('Історія аналізу (1)'));
    expect(screen.getByText(/JSON від Claude — результат прийнято/)).toBeInTheDocument();
  });
});
