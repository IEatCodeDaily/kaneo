import { createFileRoute } from "@tanstack/react-router";
import ProjectsOverview from "@/components/project/projects-overview";
import { teamSearch } from "@/lib/team-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/projects/",
)({
  component: RouteComponent,
  validateSearch: teamSearch,
});

function RouteComponent() {
  const { team } = Route.useSearch();
  return <ProjectsOverview teamId={team} />;
}
