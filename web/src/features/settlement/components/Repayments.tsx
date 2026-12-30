import { useState, type FormEvent } from 'react';
import { roundMoney, todayIso, type HouseholdSide } from '@finance-tracker/domain';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { Input } from '@/shared/ui/Input';
import { FIELD_LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/select-classes';
import { formatDate } from '@/shared/utils/format-date';
import { formatMoney } from '@/shared/utils/format-money';
import {
  useAddSettlementPaymentMutation,
  useDeleteSettlementPaymentMutation,
  type SettlementPaymentRow,
} from '../api/use-settlement-payments';
import { SIDE_LABEL } from '../labels';

type Props = Readonly<{
  emails: Record<HouseholdSide, string>;
  payments: SettlementPaymentRow[];
  startDate: string | null;
  /** Who owes now: the direction the form opens with. */
  debtor: HouseholdSide;
}>;

const DIRECTION_LABEL: Record<HouseholdSide, string> = {
  hers: 'Вона віддала йому',
  his: 'Він віддав їй',
};

export function Repayments({ emails, payments, startDate, debtor }: Props) {
  const [from, setFrom] = useState<HouseholdSide>(debtor);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => todayIso());
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const add = useAddSettlementPaymentMutation();
  const remove = useDeleteSettlementPaymentMutation();

  const amountValue = Number(amount.trim().replace(',', '.'));
  const tooEarly = startDate !== null && date < startDate;
  const ready = roundMoney(amountValue) > 0 && date !== '' && !tooEarly;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || add.isPending) return;
    add.mutate(
      {
        date,
        paid_by: emails[from],
        paid_to: emails[from === 'his' ? 'hers' : 'his'],
        amount_eur: amountValue,
        note,
      },
      {
        onSuccess: () => {
          setAmount('');
          setNote('');
        },
      },
    );
  };

  const sideOf = (email: string): HouseholdSide | null => {
    if (email === emails.his) return 'his';
    return email === emails.hers ? 'hers' : null;
  };

  return (
    <section className="rounded-md border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">Повернення готівкою</h2>
      <p className="text-xs text-slate-500">Запишіть, коли хтось віддав гроші іншому.</p>

      <form onSubmit={submit} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="col-span-2 sm:col-span-1">
          <span className={FIELD_LABEL_CLASS}>Хто кому</span>
          <select
            className={SELECT_CLASS}
            value={from}
            onChange={(event) => setFrom(event.target.value === 'his' ? 'his' : 'hers')}
          >
            <option value="hers">{DIRECTION_LABEL.hers}</option>
            <option value="his">{DIRECTION_LABEL.his}</option>
          </select>
        </label>
        <label>
          <span className={FIELD_LABEL_CLASS}>Сума, €</span>
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label>
          <span className={FIELD_LABEL_CLASS}>Дата</span>
          <Input
            type="date"
            value={date}
            {...(startDate ? { min: startDate } : {})}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <label className="col-span-2 sm:col-span-1">
          <span className={FIELD_LABEL_CLASS}>Нотатка</span>
          <Input value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
        {tooEarly && (
          <p role="alert" className="col-span-2 text-sm text-red-600 sm:col-span-4">
            Дата раніша за початок відліку.
          </p>
        )}
        <Button
          type="submit"
          className="col-span-2 sm:col-span-4"
          disabled={!ready || add.isPending}
        >
          {add.isPending ? 'Записую...' : 'Записати повернення'}
        </Button>
      </form>
      {add.isError && <ErrorDetails error={add.error} className="mt-2" />}
      {remove.isError && <ErrorDetails error={remove.error} className="mt-2" />}

      {payments.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">Повернень ще не записано.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {payments.map((payment) => {
            const side = sideOf(payment.paid_by);
            return (
              <li key={payment.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-slate-900">
                    {side ? DIRECTION_LABEL[side] : `${payment.paid_by} віддав(ла)`}{' '}
                    <span className="tabular-nums">{formatMoney(payment.amount_eur)}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatDate(payment.date)}
                    {payment.note ? ` · ${payment.note}` : ''}
                    {side && sideOf(payment.paid_to) ? '' : ' · не враховано'}
                  </p>
                </div>
                {confirming === payment.id ? (
                  <>
                    <Button
                      variant="danger"
                      disabled={remove.isPending}
                      onClick={() => remove.mutate({ id: payment.id })}
                    >
                      Так, видалити
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirming(null)}>
                      Скасувати
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    aria-label={`Видалити: ${formatDate(payment.date)}, ${side ? SIDE_LABEL[side] : payment.paid_by}`}
                    onClick={() => setConfirming(payment.id)}
                  >
                    Видалити
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
