import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Lazy view: the inbox's module graph (the notification sync engine and its
// Electric RC stack) must stay out of the eager app-shell bundle — the same
// pattern as the personal home route (SF8 review round).
const InboxView = lazy(() => import("@/components/notification/inbox-view"));

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/inbox",
)({
  component: () => (
    <Suspense fallback={null}>
      <InboxView />
    </Suspense>
  ),
});
