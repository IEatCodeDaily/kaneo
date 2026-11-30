import { createFileRoute } from "@tanstack/react-router";
import PageTitle from "@/components/page-title";
import ProjectUpdatesPanel from "@/components/project/project-updates-panel";
import { useProjectPath } from "@/components/work/project-view";
import { Surface } from "@/components/work/work-pages";
import { useProjectSlug } from "@/hooks/use-project-slug";
import { ensureWorkStrings } from "@/lib/i18n";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/projects/$projectSlug/updates/",
)({
  // the Work strings ship in a lazy bundle: have them before the page renders
  beforeLoad: () => ensureWorkStrings(),
  component: UpdatesRoute,
});
function UpdatesRoute() {
  const { project, isLoading, organizationSlug } = useProjectSlug();
  // the path is drawn as soon as the project is known
  const path = useProjectPath(
    project ?? { name: "", initiative: null },
    organizationSlug,
  );
  if (isLoading || !project) return <p>Loading…</p>;
  return (
    <>
      <PageTitle title={`${project.name} updates`} />
      <Surface title={project.name} path={path}>
        <ProjectUpdatesPanel projectId={project.id} />
      </Surface>
    </>
  );
}
