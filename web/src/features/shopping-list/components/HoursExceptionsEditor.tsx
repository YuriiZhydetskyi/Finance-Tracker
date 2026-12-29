import { useState, type FormEvent } from 'react';
import { ulid, type ShoppingListOverview, type StoreHoursException } from '@finance-tracker/domain';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { Input } from '@/shared/ui/Input';
import { FIELD_LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/select-classes';
import { useShoppingChangeMutation } from '../api/use-shopping-change-mutation';
import { formatDay } from '../utils/labels';
import { knownStores } from '../utils/shopping-items';
import { closingFromInput, isValidDay } from '../utils/week-draft';

type Props = Readonly<{ overview: ShoppingListOverview; today: string }>;

function describe(exception: StoreHoursException): string {
  const hours = exception.closed
    ? 'зачинено'
    : `${exception.opens_at ?? ''}–${exception.closes_at ?? ''}`;
  return [exception.store ?? 'усі магазини', hours, exception.note].filter(Boolean).join(', ');
}

export function HoursExceptionsEditor({ overview, today }: Props) {
  const add = useShoppingChangeMutation();
  const remove = useShoppingChangeMutation();
  const [date, setDate] = useState('');
  const [store, setStore] = useState('');
  const [closed, setClosed] = useState(true);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [note, setNote] = useState('');
  const hasHours =
    closed ||
    (opensAt !== '' && isValidDay({ closed: false, opens_at: opensAt, closes_at: closesAt }));

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate(
      {
        type: 'add_hours_exception',
        exception: {
          id: ulid(),
          store: store === '' ? null : store,
          date,
          closed,
          opens_at: closed ? null : opensAt,
          closes_at: closed ? null : closingFromInput(closesAt),
          note: note.trim() === '' ? null : note.trim(),
        },
      },
      {
        onSuccess: () => {
          setDate('');
          setNote('');
        },
      },
    );
  };

  return (
    <section aria-labelledby="shopping-exceptions-title" className="space-y-2">
      <div>
        <h2 id="shopping-exceptions-title" className="text-base font-semibold text-slate-900">
          Свята й винятки
        </h2>
        <p className="text-sm text-slate-600">
          Рядок для одного магазину важливіший за рядок для всіх.
        </p>
      </div>
      {overview.hours_exceptions.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
          {overview.hours_exceptions.map((exception) => (
            <li key={exception.id} className="flex items-center gap-2 py-1 pl-3 pr-1">
              <p className="min-w-0 flex-1 break-words text-sm">
                <span className="font-medium text-slate-900">
                  {formatDay(exception.date, today)}
                </span>
                : {describe(exception)}
              </p>
              <Button
                variant="ghost"
                className="size-11 shrink-0 px-0"
                aria-label={`Прибрати виняток: ${formatDay(exception.date, today)}, ${describe(exception)}`}
                onClick={() => remove.mutate({ type: 'delete_hours_exception', id: exception.id })}
              >
                ✕
              </Button>
            </li>
          ))}
        </ul>
      )}
      {remove.isError && <ErrorDetails error={remove.error} />}
      <form
        onSubmit={handleSubmit}
        aria-label="Новий виняток"
        className="space-y-3 rounded-md border border-slate-200 bg-white p-3"
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={FIELD_LABEL_CLASS} htmlFor="shopping-exception-date">
              Дата
            </label>
            <Input
              id="shopping-exception-date"
              type="date"
              min={today}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="h-11 min-w-0 px-2 text-base"
            />
          </div>
          <div>
            <label className={FIELD_LABEL_CLASS} htmlFor="shopping-exception-store">
              Магазин
            </label>
            <select
              id="shopping-exception-store"
              className={`${SELECT_CLASS} h-11 text-base`}
              value={store}
              onChange={(event) => setStore(event.target.value)}
            >
              <option value="">Усі магазини</option>
              {knownStores(overview).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={closed}
            onChange={(event) => setClosed(event.target.checked)}
            className="size-5"
          />
          Зачинено весь день
        </label>
        {!closed && (
          <div className="grid grid-cols-2 gap-3">
            <Input
              type="time"
              aria-label="Відчиняється"
              value={opensAt}
              onChange={(event) => setOpensAt(event.target.value)}
              className="h-11 min-w-0 px-2 text-base"
            />
            <Input
              type="time"
              aria-label="Зачиняється"
              value={closesAt}
              onChange={(event) => setClosesAt(event.target.value)}
              className="h-11 min-w-0 px-2 text-base"
            />
          </div>
        )}
        <Input
          aria-label="Нотатка до винятку"
          placeholder="Нотатка, наприклад назва свята"
          value={note}
          maxLength={200}
          onChange={(event) => setNote(event.target.value)}
          className="h-11 text-base"
        />
        {add.isError && <ErrorDetails error={add.error} />}
        <Button
          type="submit"
          variant="secondary"
          className="h-11"
          disabled={date === '' || !hasHours || add.isPending}
        >
          Додати виняток
        </Button>
      </form>
    </section>
  );
}
