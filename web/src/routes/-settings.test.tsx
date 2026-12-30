import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { routeTree } from '@/routeTree.gen';
import { PRELOAD_ROUTE_TIMEOUT_MS, preloadRoute } from '@/test/preload-route';

const { requestStatusCheck } = vi.hoisted(() => ({ requestStatusCheck: vi.fn() }));

vi.mock('@/shared/lib/supabase-client', () => ({ supabase: {} }));
vi.mock('@/features/auth', () => ({
  RequireAuth: ({ children }: { children: React.ReactNode }) => children,
  Header: () => null,
  useCurrentUser: () => ({ data: { email: 'me@example.com' } }),
  useAppUsers: () => ({ data: ['me@example.com'] }),
}));

vi.mock('@/features/notifications', () => ({
  TelegramSettings: () => <h2>telegram</h2>,
  AgentWakeupStatus: () => <h2>wake-ups</h2>,
  useRequestStatusCheck: () => ({ mutate: requestStatusCheck }),
}));

beforeAll(() => preloadRoute('/settings'), PRELOAD_ROUTE_TIMEOUT_MS);

describe('/settings', () => {
  it('shows both sections and asks the function for its state once', async () => {
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ['/settings'] }),
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Налаштування' })).toBeInTheDocument();
    expect(screen.getByText('telegram')).toBeInTheDocument();
    expect(screen.getByText('wake-ups')).toBeInTheDocument();
    expect(requestStatusCheck).toHaveBeenCalledTimes(1);
  });
});
