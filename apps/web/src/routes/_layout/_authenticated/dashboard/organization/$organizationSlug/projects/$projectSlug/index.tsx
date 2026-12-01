import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import PageTitle from "@/components/page-title";
import ProjectTabs from "@/components/project/project-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type ProjectDetail,
  ProjectView,
  useProjectPath,
} from "@/components/work/project-view";
import { Surface } from "@/components/work/work-pages";
import useGetProjectTickets from "@/hooks/queries/project/use-get-project-tickets";
import {
  useCanonicalProjectSlug,
  useProjectSlug,
} from "@/hooks/use-project-slug";
import { ensureWorkStrings } from "@/lib/i18n";

/**
 * KFL-366: unlike `board/$boardSlug/index.tsx` (which redirects to Kanban),
 * Project detail root renders Overview directly — there is no board/ticket
 * projection to redirect into for a Project.
 */
export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/projects/$projectSlug/",
)({
  // the Work strings ship in a lazy bundle: have them before the page renders
  beforeLoad: () => ensureWorkStrings(),
  component: ProjectDetailRoute,
});

// local to this file: the router plugin splits a local component out of the first bundle
function ProjectDetailRoute() {
  const { t } = useTranslation();
  const {
    project,
    usedSlugAlias,
    isLoading,
    organizationSlug,
    organizationId,
  } = useProjectSlug();
  // one fetch serves the tab's count and the page's tickets
  const { data: ticketData } = useGetProjectTickets({
    id: project?.id ?? "",
  });
  // an alias in the address gives way to the canonical slug, without a new history entry
  useCanonicalProjectSlug(
    project,
    usedSlugAlias,
    organizationSlug,
    "/dashboard/organization/$organizationSlug/projects/$projectSlug",
  );

  // the path is drawn as soon as the project is known
  const path = useProjectPath(
    project ?? { name: "", initiative: null },
    organizationSlug,
  );

  if (isLoading || !project) {
    return (
      <>
        <PageTitle title={t("projects:overview.loading")} />
        <div className="space-y-2 p-4">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-24 w-full" />
        </div>
      </>
    );
  }

  return (
    <>
      <PageTitle title={project.name} />
      <Surface title={project.name} path={path}>
        <ProjectTabs
          active="overview"
          organizationSlug={organizationSlug}
          projectSlug={project.slug}
          ticketCount={ticketData?.tickets.length}
        />
        <ProjectView
          project={project as ProjectDetail}
          tickets={ticketData?.tickets ?? []}
          organizationId={organizationId}
          organizationSlug={organizationSlug}
        />
      </Surface>
    </>
  );
}
