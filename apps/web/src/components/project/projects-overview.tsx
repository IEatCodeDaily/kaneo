import { Link } from "@tanstack/react-router";
import { ArchiveRestore, FolderKanban, Plus } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PageTitle from "@/components/page-title";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StatusDot } from "@/components/work/work-icons";
import { Dash, WorkBar } from "@/components/work/work-progress";
import { projectRoute } from "@/components/work/work-routes";
import {
  calendarDate,
  daysUntil,
  isLate,
  type Tone,
  wholePercent,
} from "@/components/work/work-state";
import { toneText } from "@/components/work/work-status";
import useUnarchiveProject from "@/hooks/mutations/project/use-unarchive-project";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import { cn } from "@/lib/cn";
import { formatDateShort } from "@/lib/format";
import { getInitials } from "@/lib/get-initials";
import CreateProjectModal from "./create-project-modal";
import ProjectHeader from "./project-header";

type LedgerProject = NonNullable<
  ReturnType<typeof useGetProjects>["data"]
>[number];

type Filter = "all" | "started" | "planned" | "completed";
const FILTERS: Filter[] = ["all", "started", "planned", "completed"];

/** A started or planned project is at risk once its date, or its next milestone's, has passed. */
const isAtRisk = (project: LedgerProject, now: Date) =>
  (project.status === "started" || project.status === "planned") &&
  (isLate(project.targetDate, false, now) ||
    isLate(project.nextMilestone?.targetDate, false, now));

const statusTone = (project: LedgerProject, now: Date): Tone => {
  if (isAtRisk(project, now)) return "red";
  if (project.status === "started") return "blue";
  if (project.status === "completed") return "green";
  return "gray";
};

/**
 * One dense table, grouped by initiative. A project sits in at most one
 * initiative; those with none, then the archived ones, close the table.
 */
export function ProjectsOverview({ teamId }: { teamId?: string }) {
  const { t } = useTranslation();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const { data: organization } = useActiveOrganization();
  const organizationId = organization?.id ?? "";
  const { canCreateProjects, canUpdateProjects } = useOrganizationPermission();
  const canCreate = canCreateProjects();
  const canUnarchive = canUpdateProjects();
  const { mutate: unarchive } = useUnarchiveProject();

  const { data: projects, isLoading } = useGetProjects({
    organizationId,
    includeArchived,
  });

  const { groups, archived, total, completed } = useMemo(() => {
    const list = (projects ?? []).filter(
      (p) => !teamId || p.leadTeamId === teamId,
    );
    const live = list.filter((p) => !p.archivedAt);
    const shown = list.filter((p) => filter === "all" || p.status === filter);
    const byInitiative = new Map<
      string,
      { id: string; name: string | null; rows: LedgerProject[] }
    >();
    for (const project of shown.filter((p) => !p.archivedAt)) {
      const key = project.initiative?.id ?? "";
      const group = byInitiative.get(key) ?? {
        id: key,
        name: project.initiative?.name ?? null,
        rows: [],
      };
      group.rows.push(project);
      byInitiative.set(key, group);
    }
    return {
      // named initiatives A–Z, then the projects with none
      groups: [...byInitiative.values()].sort((a, b) =>
        a.name === null || b.name === null
          ? Number(a.name === null) - Number(b.name === null)
          : a.name.localeCompare(b.name),
      ),
      archived: shown.filter((p) => p.archivedAt),
      total: live.length,
      completed: live.filter((p) => p.status === "completed").length,
    };
  }, [projects, filter, teamId]);

  const headerActions = canCreate ? (
    <Button
      className="gap-1"
      onClick={() => setIsCreateOpen(true)}
      size="xs"
      variant="outline"
    >
      <Plus className="h-3 w-3" />
      {t("projects:overview.newProject")}
    </Button>
  ) : null;

  if (isLoading) {
    return (
      <>
        <PageTitle title={t("projects:overview.title")} />
        <ProjectHeader
          headerActions={headerActions}
          title={t("projects:overview.title")}
        >
          <div className="space-y-2 p-3">
            {[1, 2, 3].map((i) => (
              <Skeleton className="h-12 w-full" key={i} />
            ))}
          </div>
        </ProjectHeader>
      </>
    );
  }

  if (!projects || projects.length === 0) {
    return (
      <>
        <PageTitle title={t("projects:overview.title")} />
        <ProjectHeader
          headerActions={headerActions}
          title={t("projects:overview.title")}
        >
          <Empty className="min-h-[60vh]" data-testid="projects-empty">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderKanban />
              </EmptyMedia>
              <EmptyTitle>{t("projects:overview.emptyTitle")}</EmptyTitle>
              <EmptyDescription>
                {t("projects:overview.emptyDescription")}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {canCreate && (
                <Button onClick={() => setIsCreateOpen(true)}>
                  <Plus />
                  {t("projects:overview.newProject")}
                </Button>
              )}
            </EmptyContent>
          </Empty>
        </ProjectHeader>
        <CreateProjectModal
          onClose={() => setIsCreateOpen(false)}
          open={isCreateOpen}
        />
      </>
    );
  }

  const now = new Date();
  const organizationSlug = organization?.slug ?? "";
  const rows = (list: LedgerProject[]) =>
    list.map((project) => (
      <LedgerRow
        canUnarchive={canUnarchive}
        key={project.id}
        now={now}
        onUnarchive={() => unarchive({ id: project.id })}
        organizationSlug={organizationSlug}
        project={project}
      />
    ));

  return (
    <>
      <PageTitle title={t("projects:overview.title")} />
      <ProjectHeader
        headerActions={headerActions}
        title={t("projects:overview.title")}
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-3 py-2">
          <h1 className="text-xl font-heading font-semibold">
            {t("projects:overview.title")}
          </h1>
          <span className="text-ui tabular-nums text-muted-foreground">
            {t("projects:ledger.count", { total, completed })}
          </span>
          <fieldset
            aria-label={t("projects:ledger.filterLabel")}
            className="m-0 flex items-center gap-1 border-0 p-0"
          >
            {FILTERS.map((chip) => (
              <Button
                aria-pressed={filter === chip}
                key={chip}
                onClick={() => setFilter(chip)}
                size="xs"
                variant={filter === chip ? "secondary" : "outline"}
              >
                {chip === "all"
                  ? t("projects:ledger.filterAll")
                  : t(`projects:lifecycle.${chip}`)}
              </Button>
            ))}
          </fieldset>
          <div className="ml-auto flex items-center gap-2">
            <Checkbox
              checked={includeArchived}
              id="include-archived"
              onCheckedChange={(checked) =>
                setIncludeArchived(checked === true)
              }
            />
            <label
              className="text-sm text-muted-foreground"
              htmlFor="include-archived"
            >
              {t("projects:overview.includeArchived")}
            </label>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow className="h-7 text-xs">
              <TableHead className="w-6 px-3" />
              <TableHead className="px-3">
                {t("projects:ledger.colProject")}
              </TableHead>
              <TableHead className="px-3">
                {t("projects:ledger.colDone")}
              </TableHead>
              <TableHead className="px-3">
                {t("projects:ledger.colMilestone")}
              </TableHead>
              <TableHead className="px-3">
                {t("projects:labels.lead")}
              </TableHead>
              <TableHead className="px-3">
                {t("projects:ledger.colTarget")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map((group) => (
              <GroupRows
                key={group.id}
                title={`${group.name ?? t("projects:ledger.noInitiative")} · ${group.rows.length}`}
              >
                {rows(group.rows)}
              </GroupRows>
            ))}
            {archived.length > 0 && (
              <GroupRows
                title={t("projects:ledger.archivedGroup", {
                  total: archived.length,
                })}
              >
                {rows(archived)}
              </GroupRows>
            )}
            {groups.length === 0 && archived.length === 0 && (
              <TableRow>
                <TableCell
                  className="px-3 py-6 text-center text-sm text-muted-foreground"
                  colSpan={6}
                >
                  {t("projects:ledger.noMatch")}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </ProjectHeader>
      <CreateProjectModal
        onClose={() => setIsCreateOpen(false)}
        open={isCreateOpen}
      />
    </>
  );
}

/** A group header row, uppercase and muted on the muted band, then its project rows. */
function GroupRows({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <>
      <TableRow className="bg-muted hover:bg-muted">
        <TableCell
          className="px-3 py-1 text-xs font-semibold uppercase text-muted-foreground"
          colSpan={6}
        >
          {title}
        </TableCell>
      </TableRow>
      {children}
    </>
  );
}

function LedgerRow({
  canUnarchive,
  onUnarchive,
  project,
  organizationSlug,
  now,
}: {
  canUnarchive: boolean;
  onUnarchive: () => void;
  project: LedgerProject;
  organizationSlug: string;
  now: Date;
}) {
  const { t } = useTranslation();
  const percent = wholePercent(project.progress);
  const done = project.status === "completed";
  const milestone = project.nextMilestone;
  const lead = project.leadUserName ?? project.leadTeamName;
  return (
    <TableRow className="h-11 hover:bg-row-hover">
      <TableCell className="px-3 py-2">
        {project.archivedAt && canUnarchive && (
          <Button
            aria-label={t("projects:actions.unarchive")}
            className="mr-2"
            onClick={onUnarchive}
            size="icon"
            variant="ghost"
          >
            <ArchiveRestore className="size-4" />
          </Button>
        )}
        <StatusDot
          className={toneText(statusTone(project, now))}
          label={
            isAtRisk(project, now)
              ? t("projects:ledger.atRisk")
              : t(`projects:lifecycle.${project.status}`)
          }
        />
      </TableCell>
      {/* the one column that takes the space the others leave */}
      <TableCell className="w-full max-w-0 px-3 py-2">
        <Link
          className="flex min-w-0 flex-col leading-snug hover:underline"
          params={{ organizationSlug, projectSlug: project.slug }}
          to={projectRoute}
        >
          <span className="truncate font-semibold">{project.name}</span>
          <span className="truncate text-xs font-normal text-muted-foreground">
            {project.summary}
          </span>
        </Link>
      </TableCell>
      <TableCell className="px-3 py-2 tabular-nums">
        {percent === null ? (
          <Dash />
        ) : (
          <>
            <span
              className={cn("font-medium", done && "text-muted-foreground")}
            >
              {percent}%
            </span>
            <WorkBar className="mt-1" done={done} progress={project.progress} />
          </>
        )}
      </TableCell>
      <TableCell className="w-48 min-w-0 px-3 py-2">
        {milestone ? (
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="truncate">{milestone.name}</span>
            {milestone.progress.eligible > 0 && (
              <span className="text-xs tabular-nums text-muted-foreground">
                {t("projects:ledger.milestoneProgress", {
                  completed: milestone.progress.completed,
                  eligible: milestone.progress.eligible,
                })}
              </span>
            )}
          </span>
        ) : (
          <Dash />
        )}
      </TableCell>
      <TableCell className="px-3 py-2">
        {lead ? (
          // the 24px initials disc: the full name is on hover
          <Avatar className="size-6" title={lead}>
            <AvatarFallback className="bg-(--avatar-bg) text-xs font-semibold leading-none text-secondary-foreground">
              {getInitials(lead)}
            </AvatarFallback>
          </Avatar>
        ) : (
          <Dash />
        )}
      </TableCell>
      <TableCell className="px-3 py-2 tabular-nums">
        <TargetDate now={now} project={project} />
      </TableCell>
    </TableRow>
  );
}

/**
 * Overdue is red and bold, under 14 days amber and bold, otherwise plain; a
 * completed project says when it was done (its last change: the project keeps
 * no completion date), and a canceled one sounds no alarm.
 */
function TargetDate({ project, now }: { project: LedgerProject; now: Date }) {
  const { t } = useTranslation();
  if (project.status === "completed") {
    return (
      <span className="text-muted-foreground">
        {t("projects:ledger.doneOn", {
          date: formatDateShort(project.updatedAt),
        })}
      </span>
    );
  }
  const days = daysUntil(project.targetDate, now);
  const day = calendarDate(project.targetDate);
  if (days === null || !day) return <Dash />;
  if (project.status !== "canceled" && days < 14) {
    const late = days < 0;
    return (
      <span
        className={cn(
          "font-semibold",
          late ? "text-tone-red" : "text-tone-amber",
        )}
      >
        {late
          ? t("projects:ledger.overdueDays", { days: -days })
          : days === 0
            ? t("home:due.Today")
            : t("projects:ledger.inDays", { days })}
      </span>
    );
  }
  return <span className="text-muted-foreground">{formatDateShort(day)}</span>;
}

export default ProjectsOverview;
