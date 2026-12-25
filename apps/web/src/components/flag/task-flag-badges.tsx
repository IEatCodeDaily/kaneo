import { Flag } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TaskFlag } from "@/fetchers/flag/get-task-flags";

type TaskFlagBadgesProps = {
  flags?: TaskFlag[];
};

/**
 * Board-card surface: renders only ACTIVE flags (the API already filters
 * resolved ones out unless includeResolved is asked for).
 *
 * One small icon per flag in the flag type's own colour; its name and who it
 * is for are the accessible name and the tooltip.
 */
export function TaskFlagBadges({ flags = [] }: TaskFlagBadgesProps) {
  const { t } = useTranslation();

  return flags
    .filter((flag) => !flag.resolvedAt)
    .map((flag) => {
      const target = flag.targetUserName ?? flag.targetTeamName;
      const label = [
        flag.flagTypeName,
        target && t("flags:badge.targeted", { target }),
      ]
        .filter(Boolean)
        .join(": ");
      return (
        <span
          aria-label={label}
          className="shrink-0"
          key={flag.id}
          role="img"
          style={{ color: flag.flagTypeColor ?? "#ef4444" }}
          title={label}
        >
          <Flag className="size-3.5" />
        </span>
      );
    });
}

export default TaskFlagBadges;
