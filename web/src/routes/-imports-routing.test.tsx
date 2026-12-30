import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { routeTree } from '@/routeTree.gen';
import { PRELOAD_ROUTE_TIMEOUT_MS, preloadRoute } from '@/test/preload-route';

vi.mock('@/features/auth', () => ({
  Header: () => null,
  RequireAuth: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/features/imports', () => ({
  BulkImportForm: () => <div>New batch form</div>,
  GmailImportSettings: () => null,
  ImportBatchDetail: ({ id }: { id: string }) => <div>Batch detail {id}</div>,
  useImportBatches: () => ({ data: [], isError: false }),
}));

beforeAll(() => preloadRoute('/imports/batch-123'), PRELOAD_ROUTE_TIMEOUT_MS);

describe('imports routing', () => {
  it('renders batch details instead of the new batch page for /imports/$id', async () => {
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ['/imports/batch-123'] }),
    });

    render(<RouterProvider router={router} />);

    expect(await screen.findByText('Batch detail batch-123')).toBeInTheDocument();
    expect(screen.queryByText('New batch form')).not.toBeInTheDocument();
  });

  it('sets a page title for the route', async () => {
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ['/imports/batch-123'] }),
    });

    render(<RouterProvider router={router} />);

    await screen.findByText('Batch detail batch-123');
    await waitFor(() => expect(document.title).toBe('Пакет імпорту — Finance Tracker'));
  });
});
