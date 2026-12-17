import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Lazy view: the inbox's module graph (the notification sync engine and its
// Electric RC stack) must stay out of the eager app-shell bundle — the same
// pattern as the personal home route (SF8 review round).
const InboxView = lazy(() => import("@/components/notification/inbox-view"));

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/inbox",
)({
  // Restored (SF review round): the drawer deep-link search params must be
  // coerced — a numeric ?taskId=123 otherwise flows through as a number.
  validateSearch: (search: Record<string, unknown>) => ({
    taskId: typeof search.taskId === "string" ? search.taskId : undefined,
    boardId: typeof search.boardId === "string" ? search.boardId : undefined,
    organizationId:
      typeof search.organizationId === "string"
        ? search.organizationId
        : undefined,
  }),
  component: () => (
    <Suspense fallback={null}>
      <InboxView />
    </Suspense>
  ),
});
