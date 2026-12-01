import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { formatDateShort } from "@/lib/format";
import { Dash } from "./work-progress";
import { calendarDate, daysUntil, isLate } from "./work-state";

/**
 * A target date with its distance from today.
 *
 * Red means "past the target date and still open". A finished item shows its
 * date alone: history is not an alarm.
 */
export function WorkDate({
  date,
  done = false,
  now,
  className,
}: {
  date: string | null | undefined;
  done?: boolean;
  /** The moment "today" is measured from; tests pass a fixed one. */
  now?: Date;
  className?: string;
}) {
  const { t } = useTranslation();
  const day = calendarDate(date);
  const at = now ?? new Date();
  const days = daysUntil(date, at);
  if (!day || days === null) return <Dash className={className} />;
  const late = isLate(date, done, at);
  // the plural form is chosen here and written out: the static-key gate reads literal keys only
  const label = done
    ? null
    : days === 0
      ? t("home:due.Today")
      : days > 0
        ? t(days === 1 ? "work:inDays_one" : "work:inDays_other", {
            count: days,
          })
        : t(days === -1 ? "work:daysOverdue_one" : "work:daysOverdue_other", {
            count: -days,
          });
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap tabular-nums",
        className,
      )}
    >
      <span
        title={date ?? undefined}
        className={cn(late && "font-medium text-tone-red")}
      >
        {formatDateShort(day)}
      </span>
      {label && (
        <span
          className={cn(
            "text-xs",
            late ? "font-medium text-tone-red" : "text-muted-foreground",
          )}
        >
          {label}
        </span>
      )}
    </span>
  );
}
