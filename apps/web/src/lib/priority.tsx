/** Bars lit per level; urgent has a shape of its own. */
const LIT: Record<string, number> = { low: 1, medium: 2, high: 3 };

/** Decorative: callers name the priority beside it or on the wrapper. */
export function getPriorityIcon(priority: string) {
  if (priority === "urgent") {
    return (
      <svg
        aria-hidden="true"
        className="size-3.5 text-orange-600 dark:text-orange-400"
        viewBox="0 0 16 16"
      >
        <rect fill="currentColor" height="14" rx="3" width="14" x="1" y="1" />
        <path
          d="M8 4.5v4M8 11.4v.1"
          stroke="var(--background)"
          strokeLinecap="round"
          strokeWidth="2"
        />
      </svg>
    );
  }

  const lit = LIT[priority] ?? 0;
  return (
    <svg
      aria-hidden="true"
      className="size-3.5 text-muted-foreground"
      fill="currentColor"
      viewBox="0 0 16 16"
    >
      {[1, 2, 3].map((bar) => (
        <rect
          height={lit ? bar * 4 : 2}
          key={bar}
          opacity={bar > lit ? 0.35 : undefined}
          rx="1"
          width="3.4"
          x={bar * 5 - 4}
          y={lit ? 14 - bar * 4 : 8}
        />
      ))}
    </svg>
  );
}
