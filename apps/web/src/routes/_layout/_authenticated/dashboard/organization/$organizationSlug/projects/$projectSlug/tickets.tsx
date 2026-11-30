import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import PageTitle from "@/components/page-title";
import ProjectTabs from "@/components/project/project-tabs";
import ProjectTicketPicker from "@/components/project/project-ticket-picker";
import ProjectTickets from "@/components/project/project-tickets";
import { Skeleton } from "@/components/ui/skeleton";
import { useProjectPath } from "@/components/work/project-view";
import { Surface } from "@/components/work/work-pages";
import useGetProjectTickets from "@/hooks/queries/project/use-get-project-tickets";
import {
  useCanonicalProjectSlug,
  useProjectSlug,
} from "@/hooks/use-project-slug";
import { ensureWorkStrings } from "@/lib/i18n";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/projects/$projectSlug/tickets",
)({
  // the Work strings ship in a lazy bundle: have them before the page renders
  beforeLoad: () => ensureWorkStrings(),
  component: ProjectTicketsRoute,
});

// local to this file: the router plugin splits a local component out of the first bundle
function ProjectTicketsRoute() {
  const { t } = useTranslation();
  const { project, usedSlugAlias, isLoading, organizationSlug } =
    useProjectSlug();
  const {
    data,
    error: ticketsError,
    isLoading: isLoadingTickets,
  } = useGetProjectTickets({ id: project?.id ?? "" });

  // an alias in the address gives way to the canonical slug, without a new history entry
  useCanonicalProjectSlug(
    project,
    usedSlugAlias,
    organizationSlug,
    "/dashboard/organization/$organizationSlug/projects/$projectSlug/tickets",
  );

  // the path is drawn as soon as the project is known
  const path = useProjectPath(
    project ?? { name: "", initiative: null },
    organizationSlug,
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
        <ProjectTicketPicker
          projectId={project.id}
          tickets={data?.tickets ?? []}
        />
        <ProjectTickets
          key={project.id}
          isLoading={isLoadingTickets}
          organizationSlug={organizationSlug}
          projectId={project.id}
          tickets={data?.tickets}
          error={Boolean(ticketsError)}
        />
      </Surface>
    </>
  );
}
