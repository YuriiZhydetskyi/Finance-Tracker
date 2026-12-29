import { berlinDate, type ShoppingAdvice } from '@finance-tracker/domain';
import { formatDay } from '../utils/labels';

type Props = Readonly<{ advice: ShoppingAdvice; today: string }>;

/** Written by the assistant from a snapshot of the list, so its date is always shown. */
export function AdviceCard({ advice, today }: Props) {
  const written = formatDay(berlinDate(new Date(advice.created_at)), today);
  const validUntil = formatDay(berlinDate(new Date(advice.valid_until)), today);
  return (
    <details open className="rounded-md border border-sky-200 bg-sky-50 text-sm text-sky-950">
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 px-3 py-2">
        <span className="font-semibold">Порада</span>
        <span className="text-xs text-sky-800">
          від {written}, діє до {validUntil}
        </span>
      </summary>
      <div className="space-y-2 px-3 pb-3">
        <p className="whitespace-pre-line break-words">{advice.body}</p>
        {advice.items.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {advice.items.map((entry, index) => (
              <li key={`${String(index)}-${entry.text}`} className="break-words">
                {entry.text}
                {entry.store && <span className="text-sky-800"> ({entry.store})</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
