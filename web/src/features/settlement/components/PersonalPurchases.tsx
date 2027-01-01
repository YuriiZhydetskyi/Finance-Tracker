import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { HouseholdSide } from '@finance-tracker/domain';
import { formatDate } from '@/shared/utils/format-date';
import { formatMoney } from '@/shared/utils/format-money';
import type { PersonalPurchase } from '../api/use-personal-purchases';
import { monthText } from '@/shared/utils/format-month';
import { markText } from '../labels';

const PAGE_SIZE = 50;

type Props = Readonly<{
  emails: Record<HouseholdSide, string>;
  purchases: PersonalPurchase[];
  month: string | null;
}>;

export function PersonalPurchases({ emails, purchases, month }: Props) {
  const [allTime, setAllTime] = useState(false);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const shown =
    allTime || month === null ? purchases : purchases.filter((row) => row.date.startsWith(month));

  const payerText = (email: string): string => {
    if (email === emails.his) return 'платив він';
    return email === emails.hers ? 'платила вона' : `платник: ${email}`;
  };

  return (
    <section className="rounded-md border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">Особисті покупки</h2>
      <p className="text-xs text-slate-500">
        Усе, що не позначене як «Спільне». Якщо позначка неправильна, відкрийте чек і змініть поле
        «Хто».
      </p>
      {month !== null && (
        <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={allTime}
            onChange={(event) => setAllTime(event.target.checked)}
          />
          Показати за весь час, а не лише за {monthText(month)}
        </label>
      )}
      {shown.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">Особистих покупок тут немає.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {shown.slice(0, visible).map((purchase) => (
            <li key={purchase.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-medium text-slate-900">{purchase.product_name}</p>
                <p className="text-sm text-slate-600">
                  {purchase.store} · {formatDate(purchase.date)}
                </p>
                <p className="text-xs text-slate-500">
                  Для кого: {markText(purchase.consumed_by)} · {payerText(purchase.paid_by)}
                </p>
              </div>
              <div className="shrink-0 text-right text-sm">
                <p className="font-semibold tabular-nums">{formatMoney(purchase.total_eur)}</p>
                <Link
                  to="/edit/$id"
                  params={{ id: purchase.receipt_id }}
                  className="text-teal-700 underline"
                >
                  Відкрити чек
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {visible < shown.length && (
        <button
          type="button"
          className="mt-3 text-sm text-teal-700 underline"
          onClick={() => setVisible((value) => value + PAGE_SIZE)}
        >
          Показати ще ({shown.length - visible})
        </button>
      )}
    </section>
  );
}
