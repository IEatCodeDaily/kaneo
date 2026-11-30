import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Tone } from "./work-state";
import { uniqueKeys } from "./work-state";
import { toneBg, toneText } from "./work-status";

/**
 * The 4px line every stat tile carries: a bar for a ratio, otherwise one
 * segment per item in that item's tone. A tile without one is not allowed:
 * the type has no "none".
 */
export type StatLine =
  | { kind: "bar"; percent: number }
  | { kind: "segments"; items: { tone: Tone; title: string }[] };

function StatLineView({ line }: { line: StatLine }) {
  if (line.kind === "bar") {
    const percent = Math.max(0, Math.min(100, line.percent));
    return (
      <span
        data-slot="stat-bar"
        className="mt-2 block h-1 w-full overflow-hidden rounded-full bg-foreground/15"
      >
        <span
          data-slot="stat-bar-fill"
          className="block h-full rounded-full bg-foreground"
          style={{ width: `${percent}%` }}
        />
      </span>
    );
  }
  if (!line.items.length) {
    // nothing to give a segment: the line is still there, as the rule asks
    return (
      <span
        data-slot="stat-bar"
        className="mt-2 block h-1 w-full rounded-full bg-foreground/15"
      />
    );
  }
  const keys = uniqueKeys(line.items.map(({ title }) => title));
  return (
    <span data-slot="stat-segments" className="mt-2 flex h-1 gap-px">
      {line.items.map((item, index) => (
        <span
          key={keys[index]}
          data-slot="stat-segment"
          title={item.title}
          className={cn("min-w-1 flex-1 rounded-full", toneBg(item.tone))}
        />
      ))}
    </span>
  );
}

/** One figure, what it counts, and its line. */
export function WorkStat({
  label,
  value,
  tone,
  caption,
  line,
}: {
  label: string;
  value: string | number;
  /** A count that is bad news wears its tone. */
  tone?: Tone;
  caption?: string;
  line: StatLine;
}) {
  return (
    <div data-slot="stat" className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 flex items-baseline gap-2 tabular-nums">
        <span
          data-slot="stat-value"
          className={cn(
            "text-xl font-semibold tracking-tight",
            tone && toneText(tone),
          )}
        >
          {value}
        </span>
        {/* a phone wraps a long caption; from `sm` the tile is wide enough to cut it short instead */}
        {caption && (
          <span className="min-w-0 text-xs text-muted-foreground sm:truncate">
            {caption}
          </span>
        )}
      </div>
      <StatLineView line={line} />
    </div>
  );
}

/** The strip of stat tiles under a page's header: two across on a phone, four from `sm`. */
export function WorkStats({
  children,
  tight = false,
  className,
}: {
  children: ReactNode;
  tight?: boolean;
  className?: string;
}) {
  return (
    <div
      data-slot="work-stats"
      className={cn(
        "mt-4 grid grid-cols-2 gap-4 border-y border-border py-4 sm:grid-cols-4 sm:gap-8",
        tight && "sm:py-3",
        className,
      )}
    >
      {children}
    </div>
  );
}
