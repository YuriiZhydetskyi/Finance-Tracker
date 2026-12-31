import { Button } from '@/shared/ui/Button';
import { ErrorDetails } from '@/shared/ui/ErrorDetails';
import { StoreLogo } from '@/shared/ui/StoreLogo';
import { useCardGroups, useRemoveCardFromGroupMutation } from '../api/use-card-groups';

type Props = Readonly<{ cardId: string }>;

export function CardGroupsList({ cardId }: Props) {
  const groups = useCardGroups(cardId);
  const remove = useRemoveCardFromGroupMutation();

  if (groups.isError) {
    return <ErrorDetails error={groups.error} label="Не вдалося завантажити групи варіантів" />;
  }
  if (!groups.data || groups.data.length === 0) return null;

  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <h3 className="text-xs font-semibold text-slate-600">
        Один із кількох варіантів (смаків) для
      </h3>
      <ul className="divide-y divide-slate-100">
        {groups.data.map(({ id, products: product }) => (
          <li key={id} className="flex items-center gap-3 py-2">
            <StoreLogo store={product.store} className="h-6 w-6 shrink-0" />
            <p className="min-w-0 flex-1 text-sm text-slate-900">
              {product.name} <span className="text-slate-500">· {product.store}</span>
            </p>
            <Button
              variant="ghost"
              className="px-2 text-xs"
              disabled={remove.isPending}
              onClick={() => remove.mutate(id)}
            >
              Прибрати
            </Button>
          </li>
        ))}
      </ul>
      {remove.isError ? <ErrorDetails error={remove.error} /> : null}
    </div>
  );
}
