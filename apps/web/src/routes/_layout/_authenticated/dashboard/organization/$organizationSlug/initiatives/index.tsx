import { createFileRoute } from "@tanstack/react-router";
import { Initiatives } from "@/components/work/work-pages";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/initiatives/",
)({ component: Page });

function Page() {
  const params = Route.useParams();
  return <Initiatives key={params.organizationSlug} {...params} />;
}
