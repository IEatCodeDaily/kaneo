import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import useGetMyFlags from "@/hooks/queries/flag/use-get-my-flags";
import useGetMyTasks from "@/hooks/queries/task/use-get-my-tasks";

/**
 * Count badges for the sidebar "My Tickets" entry (KFL-141).
 *
 * Two separate counts, not one combined number (KFL-422: both the outlined
 * 18px pills of ui/badge.tsx, no fill — a fill is the current item's alone):
 *   assigned -> neutral pill, same styling as the Inbox badge
 *   flagged  -> the same pill outlined in the warning tone, because a flag is
 *               someone asking for you
 *
 * "12 assigned and 2 flagged" renders as `12` in the neutral pill and `2` in the
 * warning-outlined one. They are independent counts: a ticket that is both
 * assigned to you and flagged for you appears in both, because it is one
 * ticket wearing two different hats.
 *
 * Each badge hides itself at zero rather than showing a "0".
 */
function MyTasksCountBadge({ organizationId }: { organizationId?: string }) {
  const { t } = useTranslation();
  const { data: tasks } = useGetMyTasks({
    organizationId,
    // Mirror the My Tickets page's default "All" tab so the sidebar badge
    // reconciles with the list the user actually sees (assigned + team +
    // created + participated, non-final). The fetcher used to count only
    // "assigned", which read as 56 while the page showed 101.
    relation: "all",
    includeCompleted: false,
    // The API caps at 100; combined with the "99+" render cap below, the
    // badge never silently understates a large queue (it would otherwise
    // show the fetcher's 50-row page size as a "real" total).
    limit: 100,
  });
  const { data: flags } = useGetMyFlags(organizationId);

  const assignedCount = (tasks ?? []).length;
  // Resolved flags are finished work and must not be counted.
  const flaggedCount = (flags ?? []).filter((flag) => !flag.resolvedAt).length;

  if (assignedCount === 0 && flaggedCount === 0) return null;

  return (
    <span className="flex shrink-0 items-center gap-1">
      {flaggedCount > 0 && (
        <Badge
          size="count"
          variant="attention"
          aria-label={t("myTasks:flaggedCount", { count: flaggedCount })}
          title={t("myTasks:flaggedCount", { count: flaggedCount })}
          role="status"
          data-testid="my-tasks-flagged-badge"
        >
          {flaggedCount > 99 ? "99+" : flaggedCount}
        </Badge>
      )}
      {assignedCount > 0 && (
        <Badge
          size="count"
          variant="count"
          aria-label={t("myTasks:count", { count: assignedCount })}
          title={t("myTasks:count", { count: assignedCount })}
          role="status"
          data-testid="my-tasks-count-badge"
        >
          {assignedCount > 99 ? "99+" : assignedCount}
        </Badge>
      )}
    </span>
  );
}

export default MyTasksCountBadge;
