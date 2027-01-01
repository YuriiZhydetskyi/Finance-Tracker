import {
  HOUSEHOLD_SIDES,
  averagingDays,
  todayIso,
  type HouseholdSide,
  type SummaryNutrientKey,
} from '@finance-tracker/domain';
import { SIDE_LABEL } from '@/features/settlement';
import { StatsPeriodPicker, useStatsDateRange } from '@/features/stats';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { PageTitle } from '@/shared/ui/PageTitle';
import { useNutritionSummary } from '../api/use-nutrition-summary';
import { CoveragePanel } from './CoveragePanel';
import { NutrientBreakdown } from './NutrientBreakdown';
import { NutrientFigures } from './NutrientFigures';

type Props = Readonly<{
  side: HouseholdSide | null;
  nutrient: SummaryNutrientKey;
  onSideChange: (next: HouseholdSide | null) => void;
  onNutrientChange: (next: SummaryNutrientKey) => void;
}>;

const message = (text: string) => (
  <p className="rounded-md border border-slate-200 bg-white p-4 text-sm text-slate-500">{text}</p>
);

export function NutritionPage({ side, nutrient, onSideChange, onNutrientChange }: Props) {
  const range = useStatsDateRange();
  const query = useNutritionSummary(range, side);
  const summary = query.data;

  const content = () => {
    if (range === null) return message('Вкажіть початок і кінець свого періоду.');
    if (query.isError) {
      return <ErrorDetails error={query.error} label="Не вдалося завантажити" />;
    }
    if (!summary) return message('Завантажую...');
    if (summary.totals.eur <= 0) return message('За цей період покупок продуктів немає.');
    return (
      <div
        aria-busy={query.isPlaceholderData}
        className={`space-y-4 ${query.isPlaceholderData ? 'opacity-60 transition-opacity' : ''}`}
      >
        <CoveragePanel totals={summary.totals} />
        <NutrientFigures
          totals={summary.totals}
          days={averagingDays(range, summary.totals.first_date, todayIso())}
        />
        <NutrientBreakdown
          summary={summary}
          range={range}
          nutrient={nutrient}
          onNutrientChange={onNutrientChange}
        />
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <PageTitle>Харчування</PageTitle>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Харчування</h1>
        <p className="text-sm text-slate-600">
          Харчова цінність купленого за датою чека. Викинуте не віднімається.
        </p>
      </div>

      <StatsPeriodPicker />
      <fieldset className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">Чиї покупки</legend>
        {[null, ...HOUSEHOLD_SIDES].map((option) => (
          <Button
            key={option ?? 'all'}
            variant={side === option ? 'primary' : 'secondary'}
            className="h-9 px-3"
            aria-pressed={side === option}
            onClick={() => onSideChange(option)}
          >
            {option === null ? 'Разом' : SIDE_LABEL[option]}
          </Button>
        ))}
        <p className="text-xs text-slate-500">
          {side === null
            ? 'Усе куплене, на всіх.'
            : 'Особисті покупки та частка спільних: навпіл або за відсотком у позначці.'}
        </p>
      </fieldset>

      {content()}
    </div>
  );
}
