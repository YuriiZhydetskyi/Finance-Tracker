import { Link } from '@tanstack/react-router';
import type { Item } from '@finance-tracker/domain';
import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { useLinkStoreProductMutation } from '../api/use-link-store-product-mutation';
import {
  useReceiptCardChoices,
  useSetItemCardChoicesMutation,
  type LineCardShare,
  type ProductCardGroup,
} from '../api/use-receipt-card-choices';
import { SharesNutrition } from './SharesNutrition';

type Line = Pick<Item, 'id' | 'product_id' | 'product_name' | 'qty' | 'total_orig'>;

const formatQty = (qty: number) => String(Number(qty.toFixed(3)));

type LineProps = Readonly<{ item: Line; group: ProductCardGroup; shares: LineCardShare[] }>;

function PurchaseLine({ item, group, shares }: LineProps) {
  const setChoices = useSetItemCardChoicesMutation();
  const setUsual = useLinkStoreProductMutation();
  const busy = setChoices.isPending || setUsual.isPending;

  const chosen = new Map(
    shares.filter((share) => share.source === 'chosen').map((share) => [share.card.id, share.qty]),
  );
  const rest = item.qty - [...chosen.values()].reduce((sum, qty) => sum + qty, 0);
  // One piece, or a weight, is one flavour: a single tap. Several pieces are counted.
  const counted = Number.isInteger(item.qty) && item.qty > 1;

  const choose = (cardId: string, qty: number) => {
    const next = counted ? new Map(chosen) : new Map<string, number>();
    next.set(cardId, qty);
    setChoices.mutate({
      itemId: item.id,
      choices: [...next]
        .filter(([, value]) => value > 0)
        .map(([card_id, value]) => ({ card_id, qty: value })),
    });
  };

  const usualOutsideGroup =
    group.usual_card && !group.options.some((card) => card.id === group.usual_card?.id)
      ? [group.usual_card]
      : [];

  return (
    <li>
      <details className="py-2">
        <summary className="cursor-pointer text-sm">
          <span className="font-medium text-slate-900">{item.product_name}</span>{' '}
          <span className="text-slate-500">× {formatQty(item.qty)}</span>{' '}
          <span className={rest > 0 ? 'text-amber-700' : 'text-teal-700'}>
            {rest > 0 ? `не вибрано: ${formatQty(rest)}` : 'вибрано'}
          </span>
        </summary>

        <ul className="mt-2 divide-y divide-slate-100">
          {group.options.map((card) => {
            const qty = chosen.get(card.id) ?? 0;
            return (
              <li key={card.id} className="flex items-center gap-2 py-1.5">
                <Link
                  to="/packaged-products/$id"
                  params={{ id: card.id }}
                  className="min-w-0 flex-1 text-sm text-slate-900 underline decoration-slate-300"
                >
                  {card.name}
                </Link>
                {counted ? (
                  <div className="flex shrink-0 items-center">
                    <Button
                      variant="secondary"
                      className="w-10 px-0"
                      aria-label={`Менше: ${card.name}`}
                      disabled={busy || qty <= 0}
                      onClick={() => choose(card.id, Math.max(qty - 1, 0))}
                    >
                      −
                    </Button>
                    <span className="w-9 text-center text-sm tabular-nums">{formatQty(qty)}</span>
                    <Button
                      variant="secondary"
                      className="w-10 px-0"
                      aria-label={`Більше: ${card.name}`}
                      disabled={busy || rest < 1}
                      onClick={() => choose(card.id, qty + 1)}
                    >
                      +
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant={qty > 0 ? 'primary' : 'secondary'}
                    className="shrink-0 px-3"
                    aria-pressed={qty > 0}
                    aria-label={`Це був: ${card.name}`}
                    disabled={busy}
                    onClick={() => choose(card.id, qty > 0 ? 0 : item.qty)}
                  >
                    {qty > 0 ? 'Вибрано' : 'Вибрати'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>

        <label className="mt-2 block text-xs text-slate-600">
          Якщо не вибрано, рахувати як (для всіх покупок цього товару){' '}
          <select
            className="mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900"
            value={group.usual_card?.id ?? ''}
            disabled={busy}
            onChange={(event) =>
              setUsual.mutate({
                productIds: item.product_id ? [item.product_id] : [],
                packagedProductId: event.target.value || null,
              })
            }
          >
            <option value="">середнє по всіх варіантах</option>
            {[...group.options, ...usualOutsideGroup].map((card) => (
              <option key={card.id} value={card.id}>
                {card.name}
              </option>
            ))}
          </select>
        </label>

        {setChoices.isError ? <ErrorDetails error={setChoices.error} /> : null}
        {setUsual.isError ? <ErrorDetails error={setUsual.error} /> : null}
        <SharesNutrition shares={shares} />
      </details>
    </li>
  );
}

type Props = Readonly<{ receiptId: string; items: Line[] }>;

/**
 * Lines whose receipt name covers several products: which flavours were bought.
 * Saves at once and on its own, apart from the edit form below it (ADR-0041).
 */
export function PurchaseCardChoices({ receiptId, items }: Props) {
  const lines = items.filter((item) => item.product_id != null && item.total_orig > 0);
  const productIds = [...new Set(lines.map((item) => item.product_id!))].sort((a, b) =>
    a.localeCompare(b),
  );
  const query = useReceiptCardChoices(receiptId, productIds);

  if (query.isError) {
    return <ErrorDetails error={query.error} label="Не вдалося завантажити варіанти товарів" />;
  }
  const grouped = lines.flatMap((item) => {
    const group = query.data?.groups[item.product_id!];
    return group ? [{ item, group }] : [];
  });
  if (!query.data || grouped.length === 0) return null;
  const { shares } = query.data;

  return (
    <section className="rounded-md border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">Який саме це був смак?</h2>
      <p className="mt-1 text-xs text-slate-500">
        Назва в чеку підходить до кількох товарів. Вибір зберігається одразу.
      </p>
      <ul className="mt-1 divide-y divide-slate-100">
        {grouped.map(({ item, group }) => (
          <PurchaseLine
            key={item.id}
            item={item}
            group={group}
            shares={shares.filter((share) => share.item_id === item.id)}
          />
        ))}
      </ul>
    </section>
  );
}
