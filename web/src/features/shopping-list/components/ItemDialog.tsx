import { useState, type FormEvent } from 'react';
import {
  ShoppingItemFieldsSchema,
  berlinDate,
  type PriceBasis,
  type ShoppingLink,
  type ShoppingListItem,
  type StorePreference,
} from '@finance-tracker/domain';
import { useDebounce } from '@/shared/hooks/use-debounce';
import { useModalDialog } from '@/shared/hooks/use-modal-dialog';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { Input } from '@/shared/ui/Input';
import { FIELD_LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/select-classes';
import { useShoppingChangeMutation } from '../api/use-shopping-change-mutation';
import { MIN_SEARCH_LENGTH, useShoppingProductSearch } from '../api/use-shopping-product-search';
import { BASIS_LABEL, LINK_KIND_LABEL, UNIT_LABEL, formatDay, personName } from '../utils/labels';
import { changedFields, parseAmount } from '../utils/shopping-items';
import { PriceList } from './PriceList';
import { SuggestionList } from './SuggestionList';

type Unit = keyof typeof UNIT_LABEL;

type Props = Readonly<{
  item: ShoppingListItem;
  stores: string[];
  preference: StorePreference | undefined;
  today: string;
  onClose: () => void;
  onRemove: (item: ShoppingListItem) => void;
}>;

const STORES_LIST_ID = 'shopping-item-stores';
const amountText = (value: number | null) =>
  value === null ? '' : String(value).replace('.', ',');

export function ItemDialog({ item, stores, preference, today, onClose, onRemove }: Props) {
  const dialogRef = useModalDialog(true);
  const save = useShoppingChangeMutation();

  // What the form started from. The list refreshes behind the dialog; comparing with
  // the newer item would silently overwrite what the other person has just changed.
  const [original] = useState(item);
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note ?? '');
  const [status, setStatus] = useState(item.status === 'waiting' ? 'waiting' : 'needed');
  const [quantity, setQuantity] = useState(amountText(item.quantity));
  const [unit, setUnit] = useState<Unit>(item.unit ?? 'pcs');
  const [targetPrice, setTargetPrice] = useState(amountText(item.target_price));
  const [targetBasis, setTargetBasis] = useState<PriceBasis>(item.target_price_basis);
  const [store, setStore] = useState(item.preferred_store ?? '');
  const [link, setLink] = useState<(ShoppingLink & { id: string }) | null>(() => {
    const id = item.product_id ?? item.packaged_product_id ?? item.product_family_id;
    return item.link && id !== null ? { ...item.link, id } : null;
  });
  const [linkQuery, setLinkQuery] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const search = useShoppingProductSearch(useDebounce(linkQuery, 250));
  const suggestions = linkQuery.trim().length >= MIN_SEARCH_LENGTH ? (search.data ?? []) : [];

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = ShoppingItemFieldsSchema.safeParse({
      title,
      note,
      quantity: parseAmount(quantity),
      unit,
      status,
      target_price: parseAmount(targetPrice),
      target_price_basis: targetBasis,
      preferred_store: store,
      product_family_id: link?.kind === 'family' ? link.id : null,
      packaged_product_id: link?.kind === 'card' ? link.id : null,
      product_id: link?.kind === 'product' ? link.id : null,
    });
    if (!parsed.success) {
      setProblem('Перевір поля: назва не порожня, кількість і ціна більші за нуль.');
      return;
    }
    setProblem(null);
    const changes = changedFields(original, parsed.data);
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    const isRetied =
      'product_family_id' in changes || 'packaged_product_id' in changes || 'product_id' in changes;
    save.mutate(
      {
        type: 'edit',
        item: original,
        changes,
        ...(isRetied && {
          link: link && { kind: link.kind, name: link.name, store: link.store },
        }),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-labelledby="shopping-item-title"
      className="m-auto max-h-[92dvh] w-[min(96vw,32rem)] overflow-hidden rounded-md border border-slate-200 bg-white p-0 shadow-xl backdrop:bg-slate-900/40"
    >
      <form onSubmit={handleSubmit} className="flex max-h-[calc(92dvh-2px)] flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 py-1.5 pl-4 pr-2">
          <h2 id="shopping-item-title" className="truncate text-base font-semibold text-slate-900">
            {original.title}
          </h2>
          <Button variant="ghost" className="h-11 shrink-0" onClick={onClose}>
            Закрити
          </Button>
        </div>

        <div className="space-y-4 overflow-y-auto p-4">
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="sr-only">Коли купувати</legend>
            {(
              [
                ['needed', 'Потрібно зараз'],
                ['waiting', 'Чекаємо знижки'],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-slate-300 px-2 text-center text-sm font-medium text-slate-700 has-checked:border-slate-900 has-checked:bg-slate-900 has-checked:text-white has-focus-visible:ring-2 has-focus-visible:ring-slate-900 has-focus-visible:ring-offset-2"
              >
                <input
                  type="radio"
                  name="shopping-item-status"
                  value={value}
                  checked={status === value}
                  onChange={() => setStatus(value)}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </fieldset>

          <div>
            <label className={FIELD_LABEL_CLASS} htmlFor="shopping-item-name">
              Назва
            </label>
            <Input
              id="shopping-item-name"
              value={title}
              maxLength={200}
              onChange={(event) => setTitle(event.target.value)}
              className="h-11 text-base"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="shopping-item-quantity">
                Кількість
              </label>
              <Input
                id="shopping-item-quantity"
                inputMode="decimal"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                className="h-11 text-base"
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="shopping-item-unit">
                Одиниця
              </label>
              <select
                id="shopping-item-unit"
                className={`${SELECT_CLASS} h-11 text-base`}
                value={unit}
                onChange={(event) => setUnit(event.target.value as Unit)}
              >
                {Object.entries(UNIT_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="shopping-item-target">
                Бажана ціна, €
              </label>
              <Input
                id="shopping-item-target"
                inputMode="decimal"
                value={targetPrice}
                onChange={(event) => setTargetPrice(event.target.value)}
                className="h-11 text-base"
              />
            </div>
            <div>
              <label className={FIELD_LABEL_CLASS} htmlFor="shopping-item-basis">
                Ціна за що
              </label>
              <select
                id="shopping-item-basis"
                className={`${SELECT_CLASS} h-11 text-base`}
                value={targetBasis}
                onChange={(event) => setTargetBasis(event.target.value as PriceBasis)}
              >
                {Object.entries(BASIS_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className={FIELD_LABEL_CLASS} htmlFor="shopping-item-store">
              Магазин саме для цієї позиції
            </label>
            <Input
              id="shopping-item-store"
              list={STORES_LIST_ID}
              autoComplete="off"
              placeholder="Будь-який"
              value={store}
              onChange={(event) => setStore(event.target.value)}
              className="h-11 text-base"
            />
            <datalist id={STORES_LIST_ID}>
              {stores.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            {preference && (
              <p className="mt-1 text-xs text-slate-600">
                Вподобання для «{preference.family_name}»: {preference.stores.join(' → ')}
                {preference.note && ` (${preference.note})`}
              </p>
            )}
          </div>

          <div>
            <label className={FIELD_LABEL_CLASS} htmlFor="shopping-item-note">
              Нотатка
            </label>
            <Input
              id="shopping-item-note"
              value={note}
              maxLength={1000}
              onChange={(event) => setNote(event.target.value)}
              className="h-11 text-base"
            />
          </div>

          <div className="space-y-2">
            <label className={FIELD_LABEL_CLASS} htmlFor="shopping-item-link">
              Товар
            </label>
            {link ? (
              <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 py-1 pl-3 pr-1">
                <p className="min-w-0 flex-1 text-sm">
                  <span className="block break-words font-medium text-slate-900">{link.name}</span>
                  <span className="block text-xs text-slate-500">
                    {LINK_KIND_LABEL[link.kind]}
                    {link.store && ` · ${link.store}`}
                  </span>
                </p>
                <Button variant="ghost" className="h-11 shrink-0" onClick={() => setLink(null)}>
                  Відв’язати
                </Button>
              </div>
            ) : (
              <>
                <Input
                  id="shopping-item-link"
                  type="search"
                  autoComplete="off"
                  placeholder="Знайти серед купленого"
                  value={linkQuery}
                  onChange={(event) => setLinkQuery(event.target.value)}
                  className="h-11 text-base"
                />
                <SuggestionList
                  suggestions={suggestions}
                  onPick={(suggestion) => {
                    setLink(suggestion);
                    setLinkQuery('');
                  }}
                />
              </>
            )}
          </div>

          <section aria-label="Ціни">
            <h3 className={FIELD_LABEL_CLASS}>Остання ціна в кожному магазині</h3>
            <PriceList item={item} today={today} />
          </section>

          <p className="text-xs text-slate-500">
            Додано {formatDay(berlinDate(new Date(item.created_at)), today)},{' '}
            {personName(item.added_by)}
          </p>
        </div>

        <div className="space-y-2 border-t border-slate-200 px-4 py-3">
          {problem && (
            <p role="alert" className="text-sm text-red-600">
              {problem}
            </p>
          )}
          {save.isError && <ErrorDetails error={save.error} />}
          <div className="flex justify-between gap-2">
            <Button variant="ghost" className="h-11 text-red-700" onClick={() => onRemove(item)}>
              Прибрати
            </Button>
            <Button type="submit" className="h-11" disabled={save.isPending}>
              {save.isPending ? 'Зберігаю…' : 'Зберегти'}
            </Button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
