import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import PageTitle from "@/components/page-title";
import ProjectTabs from "@/components/project/project-tabs";
import { ProjectTicketsTab } from "@/components/project/project-tickets";
import { Skeleton } from "@/components/ui/skeleton";
import { useProjectPath } from "@/components/work/project-view";
import { Surface } from "@/components/work/work-pages";
import useGetProjectMilestones from "@/hooks/queries/project/use-get-project-milestones";
import useGetProjectTickets from "@/hooks/queries/project/use-get-project-tickets";
import {
  useCanonicalProjectSlug,
  useProjectSlug,
} from "@/hooks/use-project-slug";
import { ensureWorkStrings } from "@/lib/i18n";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/projects/$projectSlug/tickets",
)({
  beforeLoad: () => ensureWorkStrings(),
  // ?milestone=<id> is the address a milestone's name opens: the list, narrowed to it
  validateSearch: (
    search: Record<string, unknown>,
  ): { milestone?: string } => ({
    milestone:
      typeof search.milestone === "string" ? search.milestone : undefined,
  }),
  component: ProjectTicketsRoute,
});

// local to this file: the router plugin splits a local component out of the first bundle
function ProjectTicketsRoute() {
  const { t } = useTranslation();
  const { milestone } = Route.useSearch();
  const { project, usedSlugAlias, isLoading, organizationSlug } =
    useProjectSlug();
  const {
    data,
    error: ticketsError,
    isLoading: isLoadingTickets,
  } = useGetProjectTickets({ id: project?.id ?? "" });
  const { data: milestones } = useGetProjectMilestones(project?.id ?? "");
  // a milestone the project no longer has narrows nothing
  const narrowed = milestone
    ? milestones?.find((entry) => entry.id === milestone)
    : undefined;

  // an alias in the address gives way to the canonical slug, without a new history entry
  useCanonicalProjectSlug(
    project,
    usedSlugAlias,
    organizationSlug,
    "/dashboard/organization/$organizationSlug/projects/$projectSlug/tickets",
  );

  // the path is drawn as soon as the project is known; an open milestone is its last step
  const path = useProjectPath(
    project ?? { name: "", initiative: null },
    organizationSlug,
    narrowed?.name,
  );

  if (isLoading || !project) {
    return (
      <>
        <PageTitle title={t("projects:tickets.title")} />
        <div className="space-y-2 p-4">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-24 w-full" />
        </div>
      </>
    );
  }

  return (
    <>
      <PageTitle title={`${project.name} — ${t("projects:tickets.title")}`} />
      <Surface title={project.name} path={path}>
        <ProjectTabs
          active="tickets"
          organizationSlug={organizationSlug}
          projectSlug={project.slug}
          ticketCount={data?.tickets.length}
        />
        <ProjectTicketsTab
          key={project.id}
          project={project}
          tickets={data?.tickets ?? []}
          organizationSlug={organizationSlug}
          only={narrowed?.id ?? null}
          isLoading={isLoadingTickets}
          error={Boolean(ticketsError)}
        />
      </Surface>
    </>
  );
}
