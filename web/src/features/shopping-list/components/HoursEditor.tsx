import { useState, type FormEvent } from 'react';
import type { ShoppingListOverview, StoreOpeningHours } from '@finance-tracker/domain';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { Input } from '@/shared/ui/Input';
import { StoreLogo } from '@/shared/ui/StoreLogo';
import { FIELD_LABEL_CLASS } from '@/shared/ui/select-classes';
import { useShoppingChangeMutation } from '../api/use-shopping-change-mutation';
import { WEEKDAY_LABEL } from '../utils/labels';
import {
  changedWeek,
  copyMondayToSaturday,
  isValidDay,
  weekDraft,
  type DayDraft,
} from '../utils/week-draft';
import { knownStores, summarizeWeek } from '../utils/shopping-items';

const STORES_LIST_ID = 'shopping-hours-stores';

type FormProps = Readonly<{ store: string; days: StoreOpeningHours[]; onClose: () => void }>;

function HoursForm({ store, days, onClose }: FormProps) {
  const save = useShoppingChangeMutation();
  // Only the days changed against this starting point are written.
  const [original] = useState(() => weekDraft(days));
  const [week, setWeek] = useState(original);
  const isValid = week.every(isValidDay);

  const update = (index: number, change: Partial<DayDraft>) =>
    setWeek((current) =>
      current.map((day, position) => (position === index ? { ...day, ...change } : day)),
    );

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const { saved, cleared_weekdays } = changedWeek(store, original, week);
    if (saved.length === 0 && cleared_weekdays.length === 0) {
      onClose();
      return;
    }
    save.mutate(
      { type: 'save_hours', store, days: saved, cleared_weekdays },
      { onSuccess: onClose },
    );
  };

  return (
    <form
      onSubmit={handleSubmit}
      aria-label={`Години роботи: ${store}`}
      className="space-y-2 rounded-md border border-slate-300 bg-white p-3"
    >
      <p className="font-medium text-slate-900">{store}</p>
      <p className="text-xs text-slate-600">
        Порожній день означає «невідомо». Зачинення о 00:00 — це північ.
      </p>
      {week.map((day, index) => {
        const label = WEEKDAY_LABEL[index] ?? '';
        return (
          <div key={label} className="flex items-center gap-2">
            <span className="w-6 shrink-0 text-sm text-slate-700">{label}</span>
            <Input
              type="time"
              aria-label={`${label}: відчиняється`}
              value={day.opens_at}
              disabled={day.closed}
              onChange={(event) => update(index, { opens_at: event.target.value })}
              className="h-11 min-w-0 px-2 text-base"
            />
            <Input
              type="time"
              aria-label={`${label}: зачиняється`}
              value={day.closes_at}
              disabled={day.closed}
              onChange={(event) => update(index, { closes_at: event.target.value })}
              className="h-11 min-w-0 px-2 text-base"
            />
            <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                aria-label={`${label}: зачинено`}
                checked={day.closed}
                onChange={(event) =>
                  update(index, { closed: event.target.checked, opens_at: '', closes_at: '' })
                }
                className="size-5"
              />
              зачинено
            </label>
          </div>
        );
      })}
      <Button
        variant="secondary"
        className="h-11"
        onClick={() => setWeek((current) => copyMondayToSaturday(current))}
      >
        Понеділок на всі дні до суботи
      </Button>
      {!isValid && (
        <p role="alert" className="text-sm text-red-600">
          Вкажи обидва часи, і щоб магазин відчинявся раніше, ніж зачиняється.
        </p>
      )}
      {save.isError && <ErrorDetails error={save.error} />}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" className="h-11" disabled={save.isPending} onClick={onClose}>
          Скасувати
        </Button>
        <Button type="submit" className="h-11" disabled={!isValid || save.isPending}>
          {save.isPending ? 'Зберігаю…' : 'Зберегти'}
        </Button>
      </div>
    </form>
  );
}

type Props = Readonly<{ overview: ShoppingListOverview }>;

export function HoursEditor({ overview }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [storeText, setStoreText] = useState('');
  const storesWithHours = [...new Set(overview.opening_hours.map((day) => day.store))].sort(
    (a, b) => a.localeCompare(b),
  );
  // The store being edited keeps its place with or without saved hours: a change on
  // its way adds or empties them, and a remounted form would lose its outcome.
  const rows =
    editing === null || storesWithHours.includes(editing)
      ? storesWithHours
      : [...storesWithHours, editing].sort((a, b) => a.localeCompare(b));
  const daysOf = (store: string) => overview.opening_hours.filter((day) => day.store === store);
  const close = () => setEditing(null);
  const typed = storeText.trim();

  return (
    <section aria-labelledby="shopping-hours-title" className="space-y-2">
      <div>
        <h2 id="shopping-hours-title" className="text-base font-semibold text-slate-900">
          Години роботи
        </h2>
        <p className="text-sm text-slate-600">
          За ними видно, куди ще можна встигнути. Час берлінський.
        </p>
      </div>
      <ul className="space-y-2">
        {rows.map((store) => (
          <li key={store}>
            {editing === store ? (
              <HoursForm store={store} days={daysOf(store)} onClose={close} />
            ) : (
              <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-white py-1.5 pl-3 pr-1.5">
                <StoreLogo store={store} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">{store}</p>
                  <p className="text-xs text-slate-600">{summarizeWeek(daysOf(store))}</p>
                </div>
                <Button
                  variant="ghost"
                  className="h-11 shrink-0"
                  aria-label={`Змінити години: ${store}`}
                  onClick={() => setEditing(store)}
                >
                  Змінити
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (typed === '') return;
          setEditing(typed);
          setStoreText('');
        }}
      >
        <label className={FIELD_LABEL_CLASS} htmlFor="shopping-hours-store">
          Ще один магазин
        </label>
        <div className="flex gap-2">
          <Input
            id="shopping-hours-store"
            list={STORES_LIST_ID}
            autoComplete="off"
            placeholder="Магазин"
            value={storeText}
            onChange={(event) => setStoreText(event.target.value)}
            className="h-11 text-base"
          />
          <Button
            type="submit"
            variant="secondary"
            className="h-11 shrink-0"
            disabled={typed === ''}
          >
            Вказати години
          </Button>
        </div>
        <datalist id={STORES_LIST_ID}>
          {knownStores(overview)
            .filter((name) => !storesWithHours.includes(name))
            .map((name) => (
              <option key={name} value={name} />
            ))}
        </datalist>
      </form>
    </section>
  );
}
