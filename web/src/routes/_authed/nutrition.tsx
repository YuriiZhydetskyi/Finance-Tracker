import { createFileRoute } from '@tanstack/react-router';
import { HOUSEHOLD_SIDES, SUMMARY_NUTRIENT_KEYS } from '@finance-tracker/domain';
import { z } from 'zod';
import { NutritionPage } from '@/features/nutrition';

const NutritionSearchSchema = z.object({
  who: z.enum(HOUSEHOLD_SIDES).optional().catch(undefined),
  nutrient: z.enum(SUMMARY_NUTRIENT_KEYS).optional().catch(undefined),
});

export const Route = createFileRoute('/_authed/nutrition')({
  component: NutritionRoute,
  validateSearch: NutritionSearchSchema,
});

function NutritionRoute() {
  const { who, nutrient } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <NutritionPage
      side={who ?? null}
      nutrient={nutrient ?? 'energy_kcal'}
      onSideChange={(next) =>
        void navigate({
          search: (previous) => ({ ...previous, who: next ?? undefined }),
          replace: true,
        })
      }
      onNutrientChange={(next) =>
        void navigate({
          search: (previous) => ({ ...previous, nutrient: next }),
          replace: true,
        })
      }
    />
  );
}
