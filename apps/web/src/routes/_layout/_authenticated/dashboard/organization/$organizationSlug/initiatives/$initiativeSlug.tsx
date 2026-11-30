import { createFileRoute } from "@tanstack/react-router";
import { Initiative } from "@/components/work/work-pages";
import { ensureWorkStrings } from "@/lib/i18n";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/initiatives/$initiativeSlug",
)({
  // the Work strings ship in a lazy bundle: have them before the page renders
  beforeLoad: () => ensureWorkStrings(),
  component: Page,
});

function Page() {
  const params = Route.useParams();
  return (
    <Initiative
      key={params.organizationSlug + params.initiativeSlug}
      {...params}
    />
  );
}
