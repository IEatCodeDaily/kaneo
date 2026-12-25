import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  CalendarClock,
  CalendarX,
  ChevronDown,
  Flag,
  Flame,
  Loader2,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { TicketFieldItems } from "@/components/board/board-view-options";
import Layout from "@/components/common/layout";
import OrganizationLayout from "@/components/common/organization-layout";
import { ToolbarButton } from "@/components/common/toolbar-button";
import { ToolbarSearch } from "@/components/common/toolbar-search";
import TaskFlagBadges from "@/components/flag/task-flag-badges";
import TaskCardLabels from "@/components/kanban-board/task-labels";
import PageTitle from "@/components/page-title";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import TaskAssigneeAvatar from "@/components/task/task-assignee-avatar";
import TaskDetailsSheet from "@/components/task/task-details-sheet";
import TaskDueDateBadge from "@/components/task/task-due-date-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import type { MyTasksRelation } from "@/fetchers/task/get-my-tasks";
import useGetLabelsByOrganization from "@/hooks/queries/label/use-get-labels-by-organization";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { useGetActiveOrganizationMembers } from "@/hooks/queries/organization-members/use-get-active-organization-members";
import useInfiniteMyTasks from "@/hooks/queries/task/use-infinite-my-tasks";
import { useLocalDay } from "@/hooks/use-local-day";
import { useIsMobile } from "@/hooks/use-mobile";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import {
  matchesTaskFilters,
  useTaskFiltersWithLabelsSupport,
} from "@/hooks/use-task-filters-with-labels-support";
import { getColumnIcon } from "@/lib/column";
import { getPriorityLabel } from "@/lib/i18n/domain";
import {
  groupMyTasks,
  isImportantTask,
  type MyTasksGroup,
  type MyTasksSort,
  sortMyTasks,
  ticketDueState,
} from "@/lib/my-tasks-view";
import { getPriorityIcon } from "@/lib/priority";
import { teamSearch } from "@/lib/team-search";
import queryClient from "@/query-client";
import { useUserPreferencesStore } from "@/store/user-preferences";

// The filter menu is board-sized; load it on demand so My Tickets (which
// lives in the entry chunk) does not grow the first-load bundle.
const BoardToolbar = lazy(() => import("@/components/board/board-toolbar"));
const CreateTaskModal = lazy(
  () => import("@/components/shared/modals/create-task-modal"),
);

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/organization/$organizationSlug/my-tasks",
)({
  component: MyTasksComponent,
  // The open ticket lives in the URL so the drawer survives reloads and
  // links, exactly like the board drawer.
  validateSearch: (
    search: Record<string, unknown>,
  ): { taskId?: string; boardId?: string; team?: string } => ({
    ...teamSearch(search),
    taskId: typeof search.taskId === "string" ? search.taskId : undefined,
    boardId: typeof search.boardId === "string" ? search.boardId : undefined,
  }),
});

const RELATIONS: { value: MyTasksRelation; labelKey: string }[] = [
  { value: "all", labelKey: "myTasks:relation.all" },
  { value: "assigned", labelKey: "myTasks:relation.assigned" },
  { value: "created", labelKey: "myTasks:relation.created" },
  { value: "team", labelKey: "myTasks:relation.team" },
  { value: "followed", labelKey: "myTasks:relation.followed" },
];

const SORTS: Record<MyTasksSort, string> = {
  updated: "myTasks:sortUpdated",
  created: "tasks:sort.fields.createdAt",
  dueDate: "tasks:sort.fields.dueDate",
  priority: "tasks:sort.fields.priority",
  title: "tasks:sort.fields.title",
  number: "tasks:sort.fields.number",
};

const GROUPS: Record<MyTasksGroup, string> = {
  status: "tasks:groupBy.status",
  board: "myTasks:groupBoard",
  priority: "tasks:groupBy.priority",
  label: "tasks:groupBy.byLabel",
  dueDate: "tasks:groupBy.dueDate",
  assignee: "tasks:groupBy.assignee",
  milestone: "tasks:groupBy.milestone",
  none: "tasks:groupBy.none",
};

/**
 * Cross-board "My Tickets" page (#58): one line per ticket, drawn with the
 * same parts as a board card.
 */
export function MyTasksComponent() {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const organizationId = organization?.id ?? "";
  const day = useLocalDay();
  const navigate = useNavigate();
  const { taskId: openTaskId, boardId: openBoardId, team } = Route.useSearch();
  const [pickedRelation, setRelation] = useState<MyTasksRelation>("all");
  const relation = team ? "team" : pickedRelation;
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [importantOnly, setImportantOnly] = useState(false);
  const [search, setSearch] = useState("");
  const { user } = useAuth();
  const displayKey = `${user?.id ?? ""}:${organizationId}`;
  const savedDisplay = useUserPreferencesStore(
    (state) => state.ticketDisplay[displayKey],
  );
  const saveDisplay = useUserPreferencesStore(
    (state) => state.setTicketDisplay,
  );
  const sort = savedDisplay?.sort ?? "updated";
  const group = savedDisplay?.group ?? "status";
  const setSort = (sort: MyTasksSort) =>
    saveDisplay(displayKey, { sort, group });
  const setGroup = (group: MyTasksGroup) =>
    saveDisplay(displayKey, { sort, group });
  const [dueFilter, setDueFilter] = useState<"overdue" | "soon" | null>(null);
  const {
    showAssignees,
    showDueDates,
    showLabels,
    showPriority,
    showTaskNumbers,
    weekStartsOn,
  } = useUserPreferencesStore();
  const isMobile = useIsMobile();
  const { canCreateTasks } = useOrganizationPermission();
  // Elsewhere a new ticket would not show up in the list it was made from.
  const showsNewTickets =
    canCreateTasks() && (relation === "all" || relation === "created");
  // The status a new ticket starts in; null while the dialog is closed.
  const [createIn, setCreateIn] = useState<string | null>(null);
  // Same Filter control and predicate as the board, persisted per user + org.
  const {
    filters,
    updateFilter,
    updateLabelFilter,
    clearFilters,
    hasActiveFilters,
  } = useTaskFiltersWithLabelsSupport(null, `my-tickets:${displayKey}`);
  const { data: members } = useGetActiveOrganizationMembers(organizationId);
  const { data: organizationLabels = [] } =
    useGetLabelsByOrganization(organizationId);
  const [collapsedBoards, setCollapsedBoards] = useState<Set<string>>(
    new Set(),
  );

  const {
    data,
    isLoading,
    isFetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isError,
    refetch,
  } = useInfiniteMyTasks({ organizationId, relation, includeCompleted });

  type MyTask = NonNullable<typeof data>["pages"][number][number];
  const allTasks: MyTask[] = (data?.pages.flat() ?? []).map((task) => ({
    ...task,
    labels: task.labels ?? [],
    dueDate: task.dueDate ?? null,
    createdAt: task.createdAt ?? task.updatedAt ?? new Date(0).toISOString(),
    updatedAt: task.updatedAt ?? task.createdAt ?? new Date(0).toISOString(),
  }));
  // Flagged is a client-side filter over the already-fetched page: cheap, and
  // it keeps the flag state visible in the count without another round trip.
  const relationFiltered: MyTask[] = allTasks.filter(
    (task) =>
      (!team || task.teamId === team) &&
      (!flaggedOnly || task.flagged) &&
      matchesTaskFilters(
        { ...task, userId: task.assigneeId ?? null },
        filters,
        weekStartsOn,
      ),
  );
  // Tickets span boards, so the status options are the statuses present in
  // the loaded tickets (one entry per status slug).
  const statusColumns = [
    ...new Map(
      allTasks
        .filter((task) => task.status)
        .map((task) => [
          task.status as string,
          {
            id: task.status as string,
            name: task.columnName ?? (task.status as string),
            isFinal: task.isFinal,
            icon: task.columnIcon,
          },
        ]),
    ).values(),
  ];
  const tasks = sortMyTasks(
    relationFiltered.filter(
      (task) =>
        (!importantOnly || isImportantTask(task, new Date(day))) &&
        (!dueFilter ||
          ticketDueState(task.dueDate, task.isFinal ?? false, new Date(day)) ===
            dueFilter) &&
        `${task.title} ${task.boardName} ${task.labels.map((label: { name: string }) => label.name).join(" ")}`
          .toLocaleLowerCase()
          .includes(search.toLocaleLowerCase()),
    ),
    sort,
  );
  const groupedTasks = groupMyTasks(tasks, group, new Date(day));
  const locallyFiltered =
    Boolean(team) ||
    hasActiveFilters ||
    flaggedOnly ||
    importantOnly ||
    dueFilter !== null ||
    search !== "";
  // Say what the number counts: shown of loaded, with "+" while more pages
  // exist (the API is paginated, so loaded is not a total).
  const loadedLabel = `${allTasks.length}${hasNextPage ? "+" : ""}`;
  const countLabel = locallyFiltered
    ? t("myTasks:shownOfLoaded", { shown: tasks.length, loaded: loadedLabel })
    : t("myTasks:loadedCount", { count: allTasks.length, loaded: loadedLabel });
  const clearLocalFilters = () => {
    clearFilters();
    setFlaggedOnly(false);
    setImportantOnly(false);
    setDueFilter(null);
    setSearch("");
  };
  const groupLabel = (name: string, first?: MyTask) => {
    if (group === "dueDate")
      return t(`home:due.${name}`, { defaultValue: name });
    if (group === "status") return first?.columnName ?? name;
    if (group === "priority") return getPriorityLabel(name);
    return name;
  };
  const ticketSearch = (
    <ToolbarSearch
      label={t("tasks:boardSearchPlaceholder")}
      clearLabel={t("tasks:boardClearSearch")}
      value={search}
      onChange={setSearch}
    />
  );

  return (
    <OrganizationLayout
      title={t("myTasks:title")}
      path={team ? undefined : [{ label: t("myTasks:title") }]}
      headerNavigation={
        // A team page has one relation: that team's tickets.
        team ? null : (
          // The padding keeps focus rings and 44px tap areas from being cut;
          // the tabs give way before the page title does.
          <div className="-my-2 flex min-w-0 shrink-99 items-center gap-1 overflow-x-auto px-1 py-2 [scrollbar-width:none] sm:ml-2">
            {RELATIONS.map(({ value, labelKey }) => (
              <Button
                key={value}
                size="sm"
                variant={relation === value ? "secondary" : "ghost"}
                aria-pressed={relation === value}
                onClick={() => setRelation(value)}
                className="px-2 text-muted-foreground text-xs aria-pressed:text-foreground pointer-coarse:text-xs"
              >
                {t(labelKey)}
              </Button>
            ))}
          </div>
        )
      }
      headerActions={
        <>
          {isMobile ? null : ticketSearch}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <ToolbarButton
                  icon={<SlidersHorizontal className="size-3.5" />}
                  label={t("tasks:display.label")}
                  applied={includeCompleted}
                />
              }
            />
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuCheckboxItem
                checked={includeCompleted}
                onCheckedChange={() =>
                  setIncludeCompleted((previous) => !previous)
                }
              >
                {t("myTasks:includeCompleted")}
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger inset>
                  {t("tasks:groupBy.label")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48">
                  <DropdownMenuRadioGroup
                    value={group}
                    onValueChange={(value) => setGroup(value as MyTasksGroup)}
                  >
                    {Object.entries(GROUPS).map(([value, labelKey]) => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        {t(labelKey)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger inset>
                  {t("tasks:sort.label")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48">
                  <DropdownMenuRadioGroup
                    value={sort}
                    onValueChange={(value) => setSort(value as MyTasksSort)}
                  >
                    {Object.entries(SORTS).map(([value, labelKey]) => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        {t(labelKey)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSeparator />
              <TicketFieldItems />
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      <PageTitle title={t("myTasks:title")} />
      <div className="flex h-full flex-col overflow-hidden">
        <h1 className="sr-only">{t("myTasks:title")}</h1>
        {/* Phones scroll the row sideways; an applied filter is 44px there. */}
        <Layout.Toolbar className="overflow-x-auto [scrollbar-width:none] max-sm:h-12">
          {isMobile ? (
            <div className="w-40 shrink-0 *:w-full">{ticketSearch}</div>
          ) : null}
          <div className="shrink-0">
            <Suspense fallback={null}>
              <BoardToolbar
                statusColumns={statusColumns}
                filters={filters}
                updateFilter={updateFilter}
                updateLabelFilter={updateLabelFilter}
                clearFilters={clearFilters}
                hasActiveFilters={hasActiveFilters}
                users={members}
                organizationLabels={organizationLabels}
                sort={{ field: "position", direction: "asc" }}
                onSortChange={() => {}}
                searchQuery=""
                onSearchQueryChange={() => {}}
                groupBy="none"
                onGroupByChange={() => {}}
                filtersOnly
              />
            </Suspense>
          </div>
          <ToolbarButton
            aria-pressed={flaggedOnly}
            onClick={() => setFlaggedOnly((previous) => !previous)}
            icon={<Flag className="size-3.5" />}
            label={t("myTasks:flagged")}
            applied={flaggedOnly}
          />
          <ToolbarButton
            aria-pressed={importantOnly}
            onClick={() => setImportantOnly((previous) => !previous)}
            icon={<Flame className="size-3.5" />}
            label={t("myTasks:important")}
            applied={importantOnly}
          />
          {(
            [
              ["overdue", "home:due.Overdue", CalendarX],
              ["soon", "home:due.Next 7 days", CalendarClock],
            ] as const
          ).map(([value, labelKey, Icon]) => (
            <ToolbarButton
              key={value}
              aria-pressed={dueFilter === value}
              onClick={() =>
                setDueFilter((previous) => (previous === value ? null : value))
              }
              icon={<Icon className="size-3.5" />}
              label={t(labelKey)}
              applied={dueFilter === value}
            />
          ))}
          <Loader2
            aria-hidden
            className={`ml-auto size-3.5 shrink-0 animate-spin text-muted-foreground ${
              isFetching ? "" : "invisible"
            }`}
          />
          <span className="shrink-0 whitespace-nowrap px-1 text-muted-foreground text-xs tabular-nums">
            {countLabel}
          </span>
        </Layout.Toolbar>

        {/* Keeps a focused line clear of the sticky group heading. */}
        <div className="flex-1 scroll-pt-9 overflow-y-auto">
          {isError && (
            <div role="alert" className="flex items-center gap-3 p-4 text-sm">
              <span>{t("home:loadError")}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void refetch()}
              >
                {t("common:error.tryAgain")}
              </Button>
            </div>
          )}
          {hasNextPage && (
            <p className="px-4 py-2 text-muted-foreground text-xs">
              {t("home:loadedOnly")}
            </p>
          )}
          {isLoading ? (
            <p className="p-4 text-muted-foreground text-sm">
              {t("myTasks:loading")}
            </p>
          ) : tasks.length === 0 && allTasks.length > 0 ? (
            <div className="flex flex-col items-center gap-2 p-8 text-center">
              <p className="text-muted-foreground text-sm">
                {t("myTasks:emptyFiltered")}
              </p>
              <Button size="sm" variant="outline" onClick={clearLocalFilters}>
                {t("common:actions.clearAllFilters")}
              </Button>
            </div>
          ) : tasks.length === 0 ? (
            <p className="p-4 text-muted-foreground text-sm">
              {t("myTasks:empty")}
            </p>
          ) : (
            <>
              {groupedTasks.map(([groupName, groupTasks]) => {
                const collapsed = collapsedBoards.has(groupName);
                const first = groupTasks[0];
                const label = groupLabel(groupName, first);
                return (
                  <section key={groupName}>
                    <div
                      className="sticky top-0 z-10 flex h-9 items-center gap-2 bg-row-hover pr-3 pl-4"
                      data-testid="ticket-group"
                    >
                      <button
                        type="button"
                        aria-expanded={!collapsed}
                        onClick={() =>
                          setCollapsedBoards((current) => {
                            const next = new Set(current);
                            if (next.has(groupName)) next.delete(groupName);
                            else next.add(groupName);
                            return next;
                          })
                        }
                        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      >
                        {group === "status" &&
                          getColumnIcon(
                            groupName,
                            first?.isFinal ?? false,
                            first?.columnIcon,
                          )}
                        {group === "priority" && getPriorityIcon(groupName)}
                        <span className="truncate font-medium text-ui">
                          {label}
                        </span>
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {groupTasks.length}
                        </span>
                        {groupedTasks.length > 1 && (
                          <span className="text-muted-foreground text-xs tabular-nums">
                            {Math.round(
                              (groupTasks.length / tasks.length) * 100,
                            )}
                            %
                          </span>
                        )}
                        <ChevronDown
                          className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${collapsed ? "-rotate-90" : ""}`}
                        />
                      </button>
                      {group === "status" &&
                        first?.status &&
                        showsNewTickets && (
                          <Button
                            aria-label={`${t("tasks:kanban.addTask")}: ${label}`}
                            className="text-muted-foreground"
                            onClick={() => setCreateIn(groupName)}
                            size="icon-xs"
                            title={t("tasks:kanban.addTask")}
                            variant="ghost"
                          >
                            <Plus />
                          </Button>
                        )}
                    </div>
                    {collapsed ? null : (
                      <ul>
                        {groupTasks.map((task) => {
                          // Archival is orthogonal to status (#226, KFL-190):
                          // the status icon stays and the glyph layers on top.
                          const boardArchived = task.boardArchivedAt != null;
                          const status = [
                            task.columnName ?? task.status,
                            boardArchived && t("myTasks:boardArchived"),
                          ]
                            .filter(Boolean)
                            .join(" · ");
                          const priority = getPriorityLabel(
                            task.priority || "no-priority",
                          );
                          const reference = task.boardSlug
                            ? `${task.boardSlug}-${task.number}`
                            : `#${task.number}`;
                          return (
                            <li key={task.id}>
                              <Link
                                from={Route.fullPath}
                                to="."
                                search={{
                                  taskId: task.id,
                                  boardId: task.boardId,
                                  team,
                                }}
                                aria-current={
                                  openTaskId === task.id ? "true" : undefined
                                }
                                className="flex h-10 items-center gap-3 px-4 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:bg-row-selected max-sm:h-12"
                                data-testid="ticket-line"
                              >
                                {showPriority && (
                                  <span
                                    aria-label={priority}
                                    className="shrink-0"
                                    role="img"
                                    title={priority}
                                  >
                                    {getPriorityIcon(task.priority ?? "")}
                                  </span>
                                )}
                                {showTaskNumbers && (
                                  <span
                                    className="min-w-16 max-w-32 shrink-0 truncate text-muted-foreground text-xs tabular-nums max-sm:hidden"
                                    title={reference}
                                  >
                                    {reference}
                                  </span>
                                )}
                                {/* Always there, so titles line up (#120). */}
                                <span
                                  aria-label={status || t("myTasks:noStatus")}
                                  className="relative inline-flex size-4 shrink-0 items-center justify-center"
                                  data-testid="my-task-status-icon"
                                  role="img"
                                  title={status || t("myTasks:noStatus")}
                                >
                                  {/* Keyed on the slug: `columnId` is a CUID. */}
                                  {getColumnIcon(
                                    task.status ?? "",
                                    task.isFinal ?? false,
                                    task.columnIcon ?? null,
                                  )}
                                  {boardArchived ? (
                                    <Archive
                                      aria-hidden="true"
                                      className="-bottom-1 -right-1 absolute size-2.5 rounded-full bg-background text-muted-foreground"
                                      data-testid="my-task-board-archived"
                                    />
                                  ) : null}
                                </span>
                                <span
                                  className="min-w-0 flex-1 truncate font-medium text-ui"
                                  data-testid="ticket-line-title"
                                  title={task.title}
                                >
                                  {task.title}
                                </span>
                                {showLabels && task.labels.length > 0 && (
                                  // One line high: labels that wrap are cut,
                                  // so the tooltip has them all. A phone line
                                  // has no room for them beside the title.
                                  <div
                                    className="h-4 max-w-1/3 shrink-0 overflow-hidden max-sm:hidden"
                                    title={task.labels
                                      .map(({ name }) => name)
                                      .join(", ")}
                                  >
                                    <TaskCardLabels labels={task.labels} />
                                  </div>
                                )}
                                {task.flagged && (
                                  <TaskFlagBadges
                                    flags={[
                                      {
                                        id: task.id,
                                        flagTypeName:
                                          task.flagName ?? t("myTasks:flagged"),
                                        flagTypeColor: task.flagColor,
                                        flagTypeIcon: task.flagIcon,
                                      },
                                    ]}
                                  />
                                )}
                                {showDueDates && task.dueDate && (
                                  <TaskDueDateBadge
                                    // Redrawn at midnight, like the filters.
                                    key={day}
                                    completedAt={task.updatedAt}
                                    dueDate={task.dueDate}
                                    status={task.isFinal ?? false}
                                  />
                                )}
                                {showAssignees && (
                                  <TaskAssigneeAvatar
                                    closed={task.isFinal ?? false}
                                    size="sm"
                                    task={{ ...task, userId: task.assigneeId }}
                                  />
                                )}
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
              {hasNextPage ? (
                <div className="flex justify-center p-4">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isFetchingNextPage}
                    onClick={() => fetchNextPage()}
                  >
                    {isFetchingNextPage
                      ? t("myTasks:loading")
                      : t("common:pagination.next")}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
      {createIn !== null ? (
        <Suspense fallback={null}>
          <CreateTaskModal
            open
            onClose={() => {
              setCreateIn(null);
              // The sidebar count too.
              void queryClient.invalidateQueries({ queryKey: ["my-tasks"] });
            }}
            status={createIn}
          />
        </Suspense>
      ) : null}
      {openTaskId && openBoardId ? (
        <TaskDetailsSheet
          taskId={openTaskId}
          boardId={openBoardId}
          organizationId={organizationId}
          onClose={() => navigate({ to: ".", search: { team } })}
        />
      ) : null}
    </OrganizationLayout>
  );
}
