import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '@/routeTree.gen';

/** Time for a cold import of a page and everything it pulls in, on a busy machine. */
export const PRELOAD_ROUTE_TIMEOUT_MS = 60_000;

/**
 * Pages are split out of the route tree and imported on first navigation. Doing that
 * in beforeAll keeps the import out of the first test's findBy* timeout.
 */
export async function preloadRoute(url: string): Promise<void> {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  await router.load();
}
