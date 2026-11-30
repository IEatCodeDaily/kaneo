import { createFileRoute } from "@tanstack/react-router";
import { Initiative } from "@/components/work/work-pages";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/initiatives/$initiativeSlug",
)({ component: Page });

function Page() {
  const params = Route.useParams();
  return (
    <Initiative
      key={params.organizationSlug + params.initiativeSlug}
      {...params}
    />
  );
}
