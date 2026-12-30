import { useState, type FormEvent } from 'react';
import type { ShoppingListItem } from '@finance-tracker/domain';
import { useProductTaxonomy } from '@/features/products/api/use-products';
import { useDebounce } from '@/shared/hooks/use-debounce';
import { Button } from '@/shared/ui/Button';
import { Input } from '@/shared/ui/Input';
import { MIN_SEARCH_LENGTH, useShoppingProductSearch } from '../api/use-shopping-product-search';
import type { ShoppingSuggestion } from '../types';
import { familyByName, findListed } from '../utils/shopping-items';
import { SuggestionList } from './SuggestionList';

export type QuickAddItem = {
  title: string;
  status: 'needed' | 'waiting';
  link: Pick<ShoppingSuggestion, 'kind' | 'id' | 'name' | 'store'> | null;
};

type Props = Readonly<{ items: ShoppingListItem[]; onAdd: (item: QuickAddItem) => void }>;

export function QuickAdd({ items, onAdd }: Props) {
  const [text, setText] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const taxonomy = useProductTaxonomy();
  const search = useShoppingProductSearch(useDebounce(text, 250));

  const title = text.trim();
  // Placeholder data answers the previous words; nothing is offered for an empty field.
  const suggestions = title.length >= MIN_SEARCH_LENGTH ? (search.data ?? []) : [];

  const add = (item: Omit<QuickAddItem, 'status'>) => {
    const listed = findListed(items, { title: item.title, link_id: item.link?.id ?? null });
    if (listed) {
      setNotice(`«${listed.title}» вже у списку`);
      return;
    }
    onAdd({ ...item, status: waiting ? 'waiting' : 'needed' });
    setText('');
    setNotice(null);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (title === '') return;
    // "Молоко" typed in full means any milk; other words stay free text until tied.
    const family = familyByName(taxonomy.data?.families ?? [], title);
    add({
      title,
      link: family ? { kind: 'family', id: family.id, name: family.name_uk, store: null } : null,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <div className="flex gap-2">
        <Input
          aria-label="Що купити"
          placeholder="Що купити?"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={200}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setNotice(null);
          }}
          className="h-12 text-base"
        />
        <Button type="submit" disabled={title === ''} className="h-12 shrink-0">
          Додати
        </Button>
      </div>
      <label className="flex min-h-10 w-fit cursor-pointer items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={waiting}
          onChange={(event) => setWaiting(event.target.checked)}
          className="size-5"
        />
        Не терміново, чекаємо знижки
      </label>
      {notice && (
        <p role="status" className="text-sm text-amber-700">
          {notice}
        </p>
      )}
      <SuggestionList
        suggestions={suggestions}
        isListed={(suggestion) =>
          findListed(items, { title: suggestion.name, link_id: suggestion.id }) !== undefined
        }
        onPick={(suggestion) =>
          add({
            title: suggestion.name,
            link: {
              kind: suggestion.kind,
              id: suggestion.id,
              name: suggestion.name,
              store: suggestion.store,
            },
          })
        }
      />
    </form>
  );
}
