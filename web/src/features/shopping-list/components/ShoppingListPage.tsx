import { useMemo, useState } from 'react';
import {
  berlinDate,
  makeShoppingItem,
  nowIso,
  planShopping,
  type ShoppingListItem,
} from '@finance-tracker/domain';
import { useCurrentUser } from '@/features/auth';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { PageTitle } from '@/shared/ui/PageTitle';
import { cn } from '@/shared/ui/cn';
import {
  useFailedShoppingChanges,
  useShoppingChangeMutation,
} from '../api/use-shopping-change-mutation';
import { ShoppingConflictError } from '../api/send-shopping-change';
import { useShoppingList } from '../api/use-shopping-list';
import { useNow } from '../hooks/use-now';
import { useOnline } from '../hooks/use-online';
import type { ShoppingAction } from '../types';
import { describeChange } from '../utils/labels';
import { knownStores } from '../utils/shopping-items';
import { AdviceCard } from './AdviceCard';
import { BoughtList } from './BoughtList';
import { HoursEditor } from './HoursEditor';
import { HoursExceptionsEditor } from './HoursExceptionsEditor';
import { ItemDialog } from './ItemDialog';
import type { ItemActions } from './ItemRow';
import { ListView } from './ListView';
import { PreferencesEditor } from './PreferencesEditor';
import { QuickAdd, type QuickAddItem } from './QuickAdd';
import { StoreView } from './StoreView';

export const SHOPPING_VIEWS = ['list', 'stores', 'settings'] as const;
export type ShoppingView = (typeof SHOPPING_VIEWS)[number];

const VIEW_LABEL: Record<ShoppingView, string> = {
  list: 'Список',
  stores: 'По магазинах',
  settings: 'Налаштування',
};

type Props = Readonly<{ view: ShoppingView; onViewChange: (view: ShoppingView) => void }>;

export function ShoppingListPage({ view, onViewChange }: Props) {
  const { overview, error, isPending, isError, unsentCount } = useShoppingList();
  const { mutate } = useShoppingChangeMutation();
  const failedChanges = useFailedShoppingChanges();
  const currentUser = useCurrentUser();
  const online = useOnline();
  const now = useNow();
  const today = berlinDate(now);

  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [removed, setRemoved] = useState<ShoppingListItem | null>(null);
  const [seenFailures, setSeenFailures] = useState<ReadonlySet<number>>(() => new Set());

  const plan = useMemo(() => overview && planShopping(overview, now), [overview, now]);
  const openItem = overview?.items.find((item) => item.id === openItemId);

  // An open editor shows its own error. Once it is closed the error is known, but a
  // change that was still waiting for the network then may yet fail: that one is new.
  const failed = failedChanges
    .filter(({ id, change }) => {
      if (seenFailures.has(id)) return false;
      if (change.type === 'edit') return !openItem;
      return change.type === 'add' || change.type === 'act' || view !== 'settings';
    })
    .at(-1);
  const markFailuresSeen = () => setSeenFailures(new Set(failedChanges.map((entry) => entry.id)));
  const closeItem = () => {
    markFailuresSeen();
    setOpenItemId(null);
  };

  const act = (item: ShoppingListItem, action: ShoppingAction, receiptId?: string) =>
    mutate({ type: 'act', item, action, receipt_id: receiptId ?? null, at: nowIso() });
  const actions: ItemActions = { onAct: act, onOpen: (item) => setOpenItemId(item.id) };

  const handleAdd = ({ title, status, link }: QuickAddItem) =>
    mutate({
      type: 'add',
      item: makeShoppingItem({
        title,
        status,
        link,
        added_by: currentUser.data?.email ?? '',
        created_at: nowIso(),
      }),
    });

  return (
    <div className="space-y-4 pb-20">
      <PageTitle>Список покупок</PageTitle>
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">Список покупок</h1>

      <nav aria-label="Вигляд" className="flex gap-1 rounded-md bg-slate-100 p-1">
        {SHOPPING_VIEWS.map((name) => (
          <button
            key={name}
            type="button"
            aria-current={view === name ? 'page' : undefined}
            onClick={() => {
              markFailuresSeen();
              onViewChange(name);
            }}
            className={cn(
              'min-h-11 flex-auto rounded px-1 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900',
              view === name ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
            )}
          >
            {VIEW_LABEL[name]}
          </button>
        ))}
      </nav>

      {!online && (
        <p
          role="status"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          Немає мережі.
          {unsentCount > 0 &&
            ` Незбережених змін: ${String(unsentCount)}. Вони підуть, щойно з’явиться зв’язок, не закривай сторінку.`}
        </p>
      )}
      {failed && (
        <div className="space-y-2 rounded-md border border-red-200 bg-red-50 px-3 py-2">
          <ErrorDetails error={failed.error} label={describeChange(failed.change)} />
          <div className="flex gap-2">
            {!(failed.error instanceof ShoppingConflictError) && (
              <Button
                variant="secondary"
                className="h-11"
                onClick={() => {
                  markFailuresSeen();
                  mutate(failed.change);
                }}
              >
                Повторити
              </Button>
            )}
            <Button variant="ghost" className="h-11" onClick={markFailuresSeen}>
              Сховати
            </Button>
          </div>
        </div>
      )}

      {isPending && <p className="text-sm text-slate-500">Завантажую…</p>}
      {isError && (
        <ErrorDetails
          error={error}
          label={overview ? 'Не вдалося оновити список' : 'Не вдалося завантажити список'}
        />
      )}

      {overview && plan && view !== 'settings' && (
        <>
          <QuickAdd items={overview.items} onAdd={handleAdd} />
          {overview.advice && <AdviceCard advice={overview.advice} today={today} />}
          {view === 'list' ? (
            <>
              <ListView items={overview.items} plan={plan} today={today} actions={actions} />
              <BoughtList items={overview.items} today={today} actions={actions} />
            </>
          ) : (
            <StoreView plan={plan} today={today} actions={actions} />
          )}
        </>
      )}
      {overview && view === 'settings' && (
        <div className="space-y-8">
          <PreferencesEditor overview={overview} />
          <HoursEditor overview={overview} />
          <HoursExceptionsEditor overview={overview} today={today} />
        </div>
      )}

      {overview && openItem && (
        <ItemDialog
          key={openItem.id}
          item={openItem}
          stores={knownStores(overview)}
          preference={overview.preferences.find(
            (entry) => entry.product_family_id === openItem.family_id,
          )}
          today={today}
          onClose={closeItem}
          onRemove={(item) => {
            act(item, 'remove');
            setRemoved(item);
            closeItem();
          }}
        />
      )}

      {removed && (
        <div
          role="status"
          className="fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white/95 px-4 py-2 backdrop-blur"
        >
          <div className="mx-auto flex max-w-3xl items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">«{removed.title}» прибрано</span>
            <Button
              variant="secondary"
              className="h-11 shrink-0"
              onClick={() => {
                act(removed, 'restore');
                setRemoved(null);
              }}
            >
              Повернути
            </Button>
            <Button
              variant="ghost"
              className="size-11 shrink-0 px-0"
              aria-label="Сховати повідомлення"
              onClick={() => setRemoved(null)}
            >
              ✕
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
