import { useState, type FormEvent } from 'react';
import type { ShoppingListOverview, StorePreference } from '@finance-tracker/domain';
import { useProductTaxonomy } from '@/features/products/api/use-products';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { Input } from '@/shared/ui/Input';
import { StoreLogo } from '@/shared/ui/StoreLogo';
import { FIELD_LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/select-classes';
import { ShoppingConflictError } from '../api/send-shopping-change';
import { useShoppingChangeMutation } from '../api/use-shopping-change-mutation';
import type { ShoppingSettingsChange } from '../types';
import { describeChange } from '../utils/labels';
import { knownStores } from '../utils/shopping-items';

const MAX_STORES = 10;
const STORES_LIST_ID = 'shopping-preference-stores';

type FormProps = Readonly<{
  /** The preference being changed, or null for a new one. */
  preference: StorePreference | null;
  overview: ShoppingListOverview;
  onClose: () => void;
  /** Somebody else's version won. The form is of no use: it was filled from the old one. */
  onConflict: (conflict: Conflict) => void;
}>;
type Conflict = { label: string; error: ShoppingConflictError };

function PreferenceForm({ preference, overview, onClose, onConflict }: FormProps) {
  const taxonomy = useProductTaxonomy();
  const save = useShoppingChangeMutation();
  const [original] = useState(preference);
  const [familyId, setFamilyId] = useState(preference?.product_family_id ?? '');
  const [stores, setStores] = useState(preference?.stores ?? []);
  const [storeText, setStoreText] = useState('');
  const [note, setNote] = useState(preference?.note ?? '');

  const taken = new Set(overview.preferences.map((entry) => entry.product_family_id));
  const families = (taxonomy.data?.families ?? []).filter((family) => !taken.has(family.id));
  const familyName =
    original?.family_name ?? families.find((family) => family.id === familyId)?.name_uk ?? null;

  const typed = storeText.trim();
  // A store typed but not added yet still counts: "Зберегти" must not drop it.
  const allStores = typed !== '' && !stores.includes(typed) ? [...stores, typed] : stores;

  const addStore = () => {
    setStores(allStores);
    setStoreText('');
  };
  const moveUp = (index: number) =>
    setStores((current) => {
      const next = [...current];
      next.splice(index - 1, 0, ...next.splice(index, 1));
      return next;
    });

  const send = (change: ShoppingSettingsChange) =>
    save.mutate(change, {
      onSuccess: onClose,
      onError: (error) => {
        if (error instanceof ShoppingConflictError) {
          onConflict({ label: describeChange(change), error });
        }
      },
    });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    send({
      type: 'save_preference',
      preference: {
        product_family_id: familyId,
        family_name: familyName,
        stores: allStores,
        note: note.trim() === '' ? null : note.trim(),
      },
      expected_updated_at: original?.updated_at ?? null,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      aria-label={original ? `Вподобання: ${original.family_name ?? ''}` : 'Нове вподобання'}
      className="space-y-3 rounded-md border border-slate-300 bg-white p-3"
    >
      {original ? (
        <p className="font-medium text-slate-900">{original.family_name}</p>
      ) : (
        <div>
          <label className={FIELD_LABEL_CLASS} htmlFor="shopping-preference-family">
            Тип товару
          </label>
          <select
            id="shopping-preference-family"
            className={`${SELECT_CLASS} h-11 text-base`}
            value={familyId}
            onChange={(event) => setFamilyId(event.target.value)}
          >
            <option value="">Обери тип</option>
            {families.map((family) => (
              <option key={family.id} value={family.id}>
                {family.name_uk} · {family.name_de}
              </option>
            ))}
          </select>
        </div>
      )}

      {stores.length > 0 && (
        <ol aria-label="Магазини за порядком" className="space-y-1">
          {stores.map((store, index) => (
            <li
              key={store}
              className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 pl-3"
            >
              <span className="text-sm tabular-nums text-slate-500">{index + 1}.</span>
              <StoreLogo store={store} />
              <span className="min-w-0 flex-1 truncate text-sm">{store}</span>
              <Button
                variant="ghost"
                className="size-11 px-0"
                aria-label={`Вище: ${store}`}
                disabled={index === 0}
                onClick={() => moveUp(index)}
              >
                ↑
              </Button>
              <Button
                variant="ghost"
                className="size-11 px-0"
                aria-label={`Прибрати магазин: ${store}`}
                onClick={() => setStores(stores.filter((entry) => entry !== store))}
              >
                ✕
              </Button>
            </li>
          ))}
        </ol>
      )}

      <div>
        <label className={FIELD_LABEL_CLASS} htmlFor="shopping-preference-store">
          {stores.length === 0 ? 'Перший вибір' : 'Наступний вибір'}
        </label>
        <div className="flex gap-2">
          <Input
            id="shopping-preference-store"
            list={STORES_LIST_ID}
            autoComplete="off"
            placeholder="Магазин"
            value={storeText}
            disabled={stores.length >= MAX_STORES}
            onChange={(event) => setStoreText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && typed !== '') {
                event.preventDefault();
                addStore();
              }
            }}
            className="h-11 text-base"
          />
          <Button
            variant="secondary"
            className="h-11 shrink-0"
            disabled={typed === ''}
            onClick={addStore}
          >
            Додати
          </Button>
        </div>
        <datalist id={STORES_LIST_ID}>
          {knownStores(overview).map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </div>

      <div>
        <label className={FIELD_LABEL_CLASS} htmlFor="shopping-preference-note">
          Чому саме так
        </label>
        <Input
          id="shopping-preference-note"
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          className="h-11 text-base"
        />
      </div>

      {save.isError && <ErrorDetails error={save.error} />}
      <div className="flex flex-wrap justify-end gap-2">
        {original && (
          <Button
            variant="ghost"
            className="mr-auto h-11 px-3 text-red-700"
            disabled={save.isPending}
            onClick={() => send({ type: 'delete_preference', preference: original })}
          >
            Прибрати
          </Button>
        )}
        <Button variant="ghost" className="h-11 px-3" disabled={save.isPending} onClick={onClose}>
          Скасувати
        </Button>
        <Button
          type="submit"
          className="h-11"
          disabled={save.isPending || familyId === '' || allStores.length === 0}
        >
          {save.isPending ? 'Зберігаю…' : 'Зберегти'}
        </Button>
      </div>
    </form>
  );
}

type Props = Readonly<{ overview: ShoppingListOverview }>;

export function PreferencesEditor({ overview }: Props) {
  const [editing, setEditing] = useState<StorePreference | 'new' | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const open = (next: StorePreference | 'new') => {
    setConflict(null);
    setEditing(next);
  };
  const close = () => setEditing(null);
  const closeWithConflict = (next: Conflict) => {
    setConflict(next);
    close();
  };
  const editedId = editing === null || editing === 'new' ? null : editing.product_family_id;
  // The row being edited stays even when the list has lost it (a removal on its way,
  // or one made elsewhere): unmounting the form would drop the outcome silently.
  const rows =
    editing === null ||
    editing === 'new' ||
    overview.preferences.some((entry) => entry.product_family_id === editedId)
      ? overview.preferences
      : [...overview.preferences, editing];
  return (
    <section aria-labelledby="shopping-preferences-title" className="space-y-2">
      <div>
        <h2 id="shopping-preferences-title" className="text-base font-semibold text-slate-900">
          Де що смачніше
        </h2>
        <p className="text-sm text-slate-600">
          Порядок магазинів для типу товару. Вподобання важливіше за ціну.
        </p>
      </div>
      {conflict && <ErrorDetails label={conflict.label} error={conflict.error} />}
      <ul className="space-y-2">
        {rows.map((preference) => (
          <li key={preference.product_family_id}>
            {editedId === preference.product_family_id ? (
              <PreferenceForm
                preference={preference}
                overview={overview}
                onClose={close}
                onConflict={closeWithConflict}
              />
            ) : (
              <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-white py-1.5 pl-3 pr-1.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">{preference.family_name}</p>
                  <p className="break-words text-sm text-slate-600">
                    {preference.stores.join(' → ')}
                  </p>
                  {preference.note && (
                    <p className="break-words text-xs text-slate-500">{preference.note}</p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  className="h-11 shrink-0"
                  aria-label={`Змінити вподобання: ${preference.family_name ?? ''}`}
                  // Just created here: its version is not known until the list is re-read.
                  disabled={preference.updated_at === ''}
                  onClick={() => open(preference)}
                >
                  Змінити
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {editing === 'new' ? (
        <PreferenceForm
          preference={null}
          overview={overview}
          onClose={close}
          onConflict={closeWithConflict}
        />
      ) : (
        <Button variant="secondary" className="h-11" onClick={() => open('new')}>
          Додати вподобання
        </Button>
      )}
    </section>
  );
}
