import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { SHOPPING_VIEWS, ShoppingListPage } from '@/features/shopping-list';

const ShoppingListSearchSchema = z.object({
  view: z.enum(SHOPPING_VIEWS).optional().catch(undefined),
});

export const Route = createFileRoute('/_authed/shopping-list')({
  component: ShoppingListRoute,
  validateSearch: ShoppingListSearchSchema,
});

function ShoppingListRoute() {
  const view = Route.useSearch().view ?? 'list';
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <ShoppingListPage
      view={view}
      onViewChange={(next) =>
        void navigate({ search: { view: next === 'list' ? undefined : next }, replace: true })
      }
    />
  );
}
