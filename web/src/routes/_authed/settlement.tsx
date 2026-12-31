import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { SettlementPage } from '@/features/settlement';

const SettlementSearchSchema = z.object({
  month: z.string().optional().catch(undefined),
});

export const Route = createFileRoute('/_authed/settlement')({
  component: SettlementRoute,
  validateSearch: SettlementSearchSchema,
});

function SettlementRoute() {
  const { month } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <SettlementPage
      month={month}
      onMonthChange={(next) => void navigate({ search: { month: next }, replace: true })}
    />
  );
}
