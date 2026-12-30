import { Button } from '@/shared/ui/Button';
import { StoreLogo } from '@/shared/ui/StoreLogo';
import type { PhotoRequestRow } from '../types';

const SHOT_LABELS: Record<string, string> = {
  front: 'лицьова сторона',
  back: 'зворот',
  nutrition: 'таблиця поживності',
  ingredients: 'склад',
  barcode: 'штрихкод',
};

type Props = Readonly<{
  requests: PhotoRequestRow[];
  onDismiss: (id: string) => void;
  busyId?: string | null;
}>;

/** Grouped by store: the list is read at home over the bag of one shop. */
export function PhotoRequestsList({ requests, onDismiss, busyId = null }: Props) {
  if (requests.length === 0) return null;
  const stores = [...new Set(requests.map((request) => request.store))];

  return (
    <section
      aria-labelledby="photo-requests-title"
      className="space-y-3 rounded-md border border-sky-200 bg-sky-50 p-4"
    >
      <div className="space-y-1">
        <h2 id="photo-requests-title" className="text-sm font-semibold text-slate-900">
          Сфотографувати ({requests.length})
        </h2>
        <p className="text-xs text-slate-600">
          Claude не знайшов ці товари в інтернеті. Поклади фото етикеток у папку «Товари» на Google
          Drive, і картка з’явиться сама.
        </p>
      </div>
      {stores.map((store) => (
        <div key={store} className="space-y-2">
          <h3 className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <StoreLogo store={store} className="h-5 w-5 shrink-0" />
            {store}
          </h3>
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
            {requests
              .filter((row) => row.store === store)
              .map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-2 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">{row.product_name}</p>
                    <p className="text-xs text-slate-600">
                      {row.requested_shots.length > 0
                        ? `${row.requested_shots.map((shot) => SHOT_LABELS[shot] ?? shot).join(', ')} · `
                        : ''}
                      {row.reason}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    className="h-8 px-3 text-xs"
                    aria-label={`Не треба фото: ${row.product_name}`}
                    disabled={busyId === row.id}
                    onClick={() => onDismiss(row.id)}
                  >
                    Не треба
                  </Button>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
