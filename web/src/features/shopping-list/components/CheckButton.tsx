type Props = Readonly<{ title: string; onClick: () => void }>;

/** The tick on the left of an item: a full-size touch target around a small circle. */
export function CheckButton({ title, onClick }: Props) {
  return (
    <button
      type="button"
      aria-label={`Куплено: ${title}`}
      onClick={onClick}
      className="group flex size-12 shrink-0 items-center justify-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
    >
      <span className="flex size-7 items-center justify-center rounded-full border-2 border-slate-400 text-transparent transition group-hover:border-emerald-600 group-hover:text-emerald-600 group-active:bg-emerald-600 group-active:text-white">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
          <path d="m5 10.5 3.5 3.5L15 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </button>
  );
}
