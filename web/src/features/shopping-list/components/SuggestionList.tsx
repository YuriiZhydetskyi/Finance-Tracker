import type { ShoppingSuggestion } from '../types';
import { LINK_KIND_LABEL } from '../utils/labels';

type Props = Readonly<{
  suggestions: ShoppingSuggestion[];
  onPick: (suggestion: ShoppingSuggestion) => void;
  isListed?: (suggestion: ShoppingSuggestion) => boolean;
}>;

function describe(suggestion: ShoppingSuggestion): string {
  return [
    LINK_KIND_LABEL[suggestion.kind],
    suggestion.brand,
    suggestion.store,
    `куплено разів: ${String(suggestion.purchases_count)}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function SuggestionList({ suggestions, onPick, isListed }: Props) {
  if (suggestions.length === 0) return null;
  return (
    <ul
      aria-label="Підказки"
      className="divide-y divide-slate-100 overflow-hidden rounded-md border border-slate-200 bg-white"
    >
      {suggestions.map((suggestion) => {
        const listed = isListed?.(suggestion) ?? false;
        return (
          <li key={`${suggestion.kind}:${suggestion.id}`}>
            <button
              type="button"
              disabled={listed}
              onClick={() => onPick(suggestion)}
              className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-50 focus:outline-none focus-visible:bg-slate-100 disabled:cursor-default disabled:opacity-60"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-900">
                  {suggestion.name}
                </span>
                <span className="block truncate text-xs text-slate-500">
                  {describe(suggestion)}
                </span>
              </span>
              {listed && <span className="shrink-0 text-xs text-slate-500">вже у списку</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
