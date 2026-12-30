import {
  debtOf,
  settlementMonths,
  summarizeSettlement,
  type HouseholdSide,
  type SettlementRepayment,
  type SettlementSum,
} from '@finance-tracker/domain';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { PageTitle } from '@/shared/ui/PageTitle';
import { formatDate } from '@/shared/utils/format-date';
import { formatMoney } from '@/shared/utils/format-money';
import { useHousehold } from '../api/use-household';
import { usePersonalPurchases, type PersonalPurchase } from '../api/use-personal-purchases';
import { useSettlementPayments, type SettlementPaymentRow } from '../api/use-settlement-payments';
import { useSettlementSums } from '../api/use-settlement-sums';
import { debtText, repaidText } from '../labels';
import { BreakdownTable } from './BreakdownTable';
import { PersonalPurchases } from './PersonalPurchases';
import { Repayments } from './Repayments';

type Props = Readonly<{
  /** `YYYY-MM` from the address; the newest month with data when absent or unknown. */
  month?: string | undefined;
  onMonthChange: (month: string) => void;
}>;

type Emails = Record<HouseholdSide, string>;

export function SettlementPage({ month, onMonthChange }: Props) {
  const household = useHousehold();
  const his = household.data?.emails.his;
  const hers = household.data?.emails.hers;
  const emails: Emails | null = his && hers ? { his, hers } : null;
  const startDate = household.data?.startDate ?? null;
  const sums = useSettlementSums(startDate, emails !== null);
  const payments = useSettlementPayments(startDate, emails !== null);
  const purchases = usePersonalPurchases(startDate, emails !== null);

  const failed = [household, sums, payments].find((query) => query.isError);
  const since = startDate ? `з ${formatDate(startDate)}` : 'за весь час';

  const heading = (
    <>
      <PageTitle>Хто кому винен</PageTitle>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Хто кому винен</h1>
        {emails && <p className="text-sm text-slate-600">Суми в EUR, рахуємо {since}</p>}
      </div>
    </>
  );

  if (failed) {
    return (
      <div className="space-y-4">
        {heading}
        <ErrorDetails error={failed.error} label="Не вдалося порахувати борг" />
      </div>
    );
  }
  if (household.isSuccess && !emails) {
    return (
      <div className="space-y-4">
        {heading}
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Ще не вказано, чий обліковий запис «Він», а чий «Вона». Це налаштовується один раз у базі
          (див. інструкцію з розгортання).
        </p>
      </div>
    );
  }
  if (!emails || !sums.data || !payments.data) {
    return (
      <div className="space-y-4">
        {heading}
        <p className="text-sm text-slate-500">Завантажую…</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {heading}
      <SettlementDetails
        emails={emails}
        startDate={startDate}
        sums={sums.data}
        payments={payments.data}
        month={month}
        onMonthChange={onMonthChange}
        purchases={purchases}
      />
    </div>
  );
}

/** Repayments between the two accounts, named by side; anything else is ignored. */
function toRepayments(
  payments: readonly SettlementPaymentRow[],
  emails: Emails,
): SettlementRepayment[] {
  const sideOf = (email: string): HouseholdSide | null => {
    if (email === emails.his) return 'his';
    return email === emails.hers ? 'hers' : null;
  };
  return payments.flatMap((payment) => {
    const from = sideOf(payment.paid_by);
    return from && sideOf(payment.paid_to)
      ? [{ date: payment.date, from_side: from, amount_eur: payment.amount_eur }]
      : [];
  });
}

type DetailsProps = Readonly<{
  emails: Emails;
  startDate: string | null;
  sums: SettlementSum[];
  payments: SettlementPaymentRow[];
  month: string | undefined;
  onMonthChange: (month: string) => void;
  purchases: PurchasesQuery;
}>;

function SettlementDetails({
  emails,
  startDate,
  sums,
  payments,
  month,
  onMonthChange,
  purchases,
}: DetailsProps) {
  const repayments = toRepayments(payments, emails);
  const months = settlementMonths(sums, repayments);
  const selected = month !== undefined && months.includes(month) ? month : (months[0] ?? null);
  const total = summarizeSettlement(sums, repayments);
  const monthly =
    selected === null
      ? null
      : summarizeSettlement(
          sums.filter((sum) => sum.month === selected),
          repayments.filter((repayment) => repayment.date.startsWith(selected)),
        );

  return (
    <>
      <section
        aria-label="Борг зараз"
        className="rounded-md border border-emerald-200 bg-emerald-50 p-4"
      >
        <p className="text-2xl font-bold text-emerald-900">{debtText(total.balance_eur)}</p>
        <p className="text-sm text-emerald-800">За покупки: {debtText(total.purchases_debt_eur)}</p>
        <p className="text-sm text-emerald-800">Готівкою: {repaidText(total.repaid_eur)}</p>
      </section>

      {total.unknown_payer_items > 0 && (
        <output className="block rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Не враховано {formatMoney(total.unknown_payer_eur)} (позицій: {total.unknown_payer_items}
          ): їх оплачено не з вашої пари облікових записів.
        </output>
      )}

      {selected !== null && monthly ? (
        <BreakdownTable
          months={months}
          month={selected}
          onMonthChange={onMonthChange}
          monthly={monthly}
          total={total}
          totalLabel={startDate ? 'Усього' : 'За весь час'}
        />
      ) : (
        <p className="text-sm text-slate-500">Чеків за цей період ще немає.</p>
      )}

      <Repayments
        emails={emails}
        payments={payments}
        startDate={startDate}
        debtor={debtOf(total.balance_eur)?.from ?? 'hers'}
      />

      <PurchasesSection emails={emails} purchases={purchases} month={selected} />
    </>
  );
}

type PurchasesQuery = Readonly<{
  data: PersonalPurchase[] | undefined;
  error: Error | null;
  isError: boolean;
}>;

function PurchasesSection({
  emails,
  purchases,
  month,
}: Readonly<{ emails: Emails; purchases: PurchasesQuery; month: string | null }>) {
  if (purchases.isError) {
    return <ErrorDetails error={purchases.error} label="Не вдалося завантажити особисті покупки" />;
  }
  if (!purchases.data) {
    return <p className="text-sm text-slate-500">Завантажую особисті покупки…</p>;
  }
  return <PersonalPurchases emails={emails} purchases={purchases.data} month={month} />;
}
