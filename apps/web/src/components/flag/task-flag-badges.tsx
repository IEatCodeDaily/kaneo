import { useTranslation } from "react-i18next";
import type { TaskFlag } from "@/fetchers/flag/get-task-flags";
import { getFlagColor, getFlagIcon } from "./flag-icon";

type TaskFlagBadgesProps = {
  flags?: (Partial<TaskFlag> &
    Pick<TaskFlag, "id" | "flagTypeName" | "flagTypeColor" | "flagTypeIcon">)[];
};

/**
 * Board-card surface: renders only ACTIVE flags (the API already filters
 * resolved ones out unless includeResolved is asked for).
 *
 * One small icon per flag, in the flag type's own shape and colour; its name
 * and who it is for are the accessible name and the tooltip.
 */
export function TaskFlagBadges({ flags = [] }: TaskFlagBadgesProps) {
  const { t } = useTranslation();

  return flags
    .filter((flag) => !flag.resolvedAt)
    .map((flag) => {
      const Icon = getFlagIcon(flag.flagTypeIcon);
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
          // Pulled toward the text colour: amber alone is too faint on white.
          style={{
            color: `color-mix(in oklab, ${getFlagColor(flag.flagTypeColor)} 70%, var(--foreground))`,
          }}
          title={label}
        >
          <Icon className="size-3.5" />
        </span>
      );
    });
}

export default TaskFlagBadges;
