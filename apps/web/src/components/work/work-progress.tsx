import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { type Share, wholePercent } from "./work-state";

/** A muted dash: an empty scope is said with a dash, never with "0 of 0". */
export function Dash({ className }: { className?: string }) {
  return <span className={cn("text-muted-foreground", className)}>—</span>;
}

/** A thin bar as wide as the share of work done. */
export function WorkBar({
  progress,
  done = false,
  className,
}: {
  progress: Share;
  done?: boolean;
  className?: string;
}) {
  const percent = wholePercent(progress);
  return (
    <span
      data-slot="progress-track"
      className={cn(
        "block h-1 w-14 shrink-0 overflow-hidden rounded-full bg-foreground/15",
        className,
      )}
    >
      {percent !== null && (
        <span
          data-slot="progress-fill"
          className={cn(
            "block h-full rounded-full",
            done ? "bg-foreground/40" : "bg-foreground",
          )}
          style={{ width: `${percent}%` }}
        />
      )}
    </span>
  );
}

/** A project row's progress: the bar, "3 of 10", then the percent. */
export function WorkProgress({
  progress,
  done = false,
  className,
}: {
  progress: Share;
  done?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const percent = wholePercent(progress);
  if (percent === null) return <Dash />;
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-2 whitespace-nowrap tabular-nums",
        className,
      )}
    >
      <WorkBar progress={progress} done={done} />
      <span className="text-xs text-muted-foreground">
        {t("work:of", {
          completed: progress.completed,
          total: progress.eligible,
        })}
      </span>
      <span className={cn("font-medium", done && "text-muted-foreground")}>
        {percent}%
      </span>
    </span>
  );
}

/** A list cell's count: "1 of 5" with the percent beside it. */
export function WorkCount({
  progress,
  className,
}: {
  progress: Share;
  className?: string;
}) {
  const { t } = useTranslation();
  const percent = wholePercent(progress);
  if (percent === null) return <Dash />;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap tabular-nums",
        className,
      )}
    >
      <span>
        {t("work:of", {
          completed: progress.completed,
          total: progress.eligible,
        })}
      </span>
      <span className="text-xs text-muted-foreground">· {percent}%</span>
    </span>
  );
}
