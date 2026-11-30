import { createFileRoute } from "@tanstack/react-router";
import { Digest } from "@/components/work/work-pages";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/digest",
)({ component: Page });

function Page() {
  const params = Route.useParams();
  return <Digest key={params.organizationSlug} {...params} />;
}
