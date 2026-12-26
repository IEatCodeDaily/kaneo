import { Link } from "@tanstack/react-router";
import {
  Box,
  CircleDot,
  GitBranch,
  MoreHorizontal,
  SquareKanban,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { DefaultAvatar } from "@/components/avatar/default-avatar";
import EntityIcon from "@/components/common/entity-icon";
import RepoAvatar from "@/components/repo/repo-avatar";
import { CustomizeSidebarDialog } from "@/components/sidebar/customize-sidebar-dialog";
import {
  applyNavLayout,
  mergeNavLayout,
  TEAM_NAV_KEYS,
} from "@/components/sidebar/nav-layout";
import {
  NavCaret,
  NavSection,
  useNavDisclosure,
} from "@/components/sidebar/nav-section";
import { useNavLayouts } from "@/components/sidebar/use-nav-layout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import {
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import useGetBoards from "@/hooks/queries/board/use-get-boards";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { useMyTeams } from "@/hooks/queries/organization/use-my-teams";
import useGetRepos from "@/hooks/queries/repo/use-get-repos";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import {
  useTargetBoardView,
  useTargetRepoView,
} from "@/hooks/use-remembered-view";
import {
  SIDEBAR_ACTIVE_PILL,
  SIDEBAR_ROUTES,
  useSidebarActive,
} from "@/hooks/use-sidebar-active";
import { cn } from "@/lib/cn";

const PAGES = [
  { key: "tickets", to: SIDEBAR_ROUTES.myTasks, icon: CircleDot },
  { key: "projects", to: SIDEBAR_ROUTES.projects, icon: Box },
  { key: "boards", to: SIDEBAR_ROUTES.orgIndex, icon: SquareKanban },
  { key: "repos", to: SIDEBAR_ROUTES.repos, icon: GitBranch },
] as const;

type TeamListProps = {
  teamId: string;
  organizationId: string;
  organizationSlug: string;
};

function TeamList({
  status,
  empty,
  items,
}: {
  status: "pending" | "error" | "success";
  empty: string;
  items: {
    id: string;
    name: string;
    icon: ReactNode;
    active: boolean;
    to: string;
    params: Record<string, string>;
  }[];
}) {
  const { t } = useTranslation();
  const { isMobile, setOpenMobile } = useSidebar();
  if (items.length === 0)
    return (
      <p
        className="py-1 ps-8 text-muted-foreground text-xs"
        role={status === "error" ? "alert" : "status"}
      >
        {status === "pending"
          ? t("navigation:sidebar.listLoading")
          : status === "error"
            ? t("navigation:sidebar.listFailed")
            : empty}
      </p>
    );
  return (
    <SidebarMenu className="pt-px ps-4">
      {items.map(({ id, name, icon, active, to, params }) => (
        <SidebarMenuItem key={id}>
          <SidebarMenuButton
            // No button in these rows; the one above them must not narrow them.
            className={cn(
              SIDEBAR_ACTIVE_PILL,
              "group-has-data-[sidebar=menu-action]/menu-item:pe-2",
            )}
            isActive={active}
            render={
              <Link
                to={to}
                params={params}
                onClick={() => isMobile && setOpenMobile(false)}
              />
            }
            title={name}
          >
            {icon}
            <span>{name}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}

function TeamBoards({
  teamId,
  organizationId,
  organizationSlug,
}: TeamListProps) {
  const { t } = useTranslation();
  const { data = [], status } = useGetBoards({ organizationId, teamId });
  const { isActive } = useSidebarActive();
  const view = useTargetBoardView();
  return (
    <TeamList
      status={status}
      empty={t("organization:boards.emptyTitle")}
      items={data.map(({ id, slug, name, icon }) => {
        const params = { organizationSlug, boardSlug: slug };
        return {
          id,
          name,
          icon: <EntityIcon className="size-3.5 shrink-0" value={icon} />,
          active: isActive(SIDEBAR_ROUTES.board, params),
          to: `${SIDEBAR_ROUTES.board}/${view}`,
          params,
        };
      })}
    />
  );
}

function TeamRepos({
  teamId,
  organizationId,
  organizationSlug,
}: TeamListProps) {
  const { t } = useTranslation();
  const { data = [], status } = useGetRepos({ organizationId, teamId });
  const { isActive } = useSidebarActive();
  const view = useTargetRepoView();
  return (
    <TeamList
      status={status}
      empty={t("organization:repos.emptyTitle")}
      items={data.map((repo) => {
        const params = { organizationSlug, repoId: repo.slug ?? repo.id };
        return {
          id: repo.id,
          name: repo.name,
          icon: <RepoAvatar repo={repo} />,
          active:
            isActive(SIDEBAR_ROUTES.repo, params) ||
            isActive(SIDEBAR_ROUTES.repo, { ...params, repoId: repo.id }),
          to: `${SIDEBAR_ROUTES.repo}/${view}`,
          params,
        };
      })}
    />
  );
}

const LISTS = { boards: TeamBoards, repos: TeamRepos };

/** Boards or Repos under a team: the name opens the page, the arrow the list. */
function TeamListToggle({
  page,
  teamName,
  ...list
}: TeamListProps & { page: keyof typeof LISTS; teamName: string }) {
  const { t } = useTranslation();
  // Closed at first: the board list comes with every ticket on those boards.
  const { open, toggle } = useNavDisclosure(
    `team:${list.teamId}:${page}`,
    true,
  );
  const List = LISTS[page];
  return (
    <>
      <SidebarMenuAction
        aria-expanded={open}
        aria-label={t("navigation:sidebar.teamList", {
          name: t(`navigation:sidebar.${page}`),
          team: teamName,
        })}
        onClick={toggle}
      >
        <NavCaret open={open} />
      </SidebarMenuAction>
      {open && <List {...list} />}
    </>
  );
}

function TeamItem({
  team,
  pages,
  organizationId,
  organizationSlug,
  isAdmin,
  onCustomize,
}: {
  team: { id: string; name: string };
  pages: (typeof PAGES)[number][];
  organizationId: string;
  organizationSlug: string;
  isAdmin: boolean;
  onCustomize: () => void;
}) {
  const { t } = useTranslation();
  const { open, toggle } = useNavDisclosure(`team:${team.id}`);
  const { isActive, team: activeTeam } = useSidebarActive();
  const { isMobile, setOpenMobile } = useSidebar();
  const params = { organizationSlug };
  return (
    <SidebarMenuItem>
      <SidebarMenuButton aria-expanded={open} onClick={toggle}>
        <span className="flex size-3.5 shrink-0 items-center justify-center overflow-hidden rounded-sm text-xs">
          <DefaultAvatar id={team.id} kind="team" name={team.name} />
        </span>
        <span className="min-w-0 truncate">{team.name}</span>
        <NavCaret open={open} />
      </SidebarMenuButton>
      {isAdmin && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuAction
                aria-label={t("navigation:sidebar.teamMenu", {
                  name: team.name,
                })}
                showOnHover
              />
            }
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={isMobile ? "bottom" : "right"}
            align={isMobile ? "end" : "start"}
            className="w-44 rounded-lg"
          >
            <DropdownMenuGroup>
              <DropdownMenuItem
                className="cursor-pointer text-sm"
                onClick={onCustomize}
              >
                <span>{t("navigation:sidebar.customizeTeamPages")}</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {open && (
        <SidebarMenu className="pt-px ps-4">
          {pages.map(({ key, to, icon: Icon }) => (
            <SidebarMenuItem key={key}>
              <SidebarMenuButton
                className={SIDEBAR_ACTIVE_PILL}
                isActive={
                  activeTeam === team.id &&
                  isActive(to, params, { exact: true })
                }
                render={
                  <Link
                    to={to}
                    params={params}
                    search={{ team: team.id }}
                    onClick={() => isMobile && setOpenMobile(false)}
                  />
                }
              >
                <Icon />
                <span>{t(`navigation:sidebar.${key}`)}</span>
              </SidebarMenuButton>
              {(key === "boards" || key === "repos") && (
                <TeamListToggle
                  organizationId={organizationId}
                  organizationSlug={organizationSlug}
                  page={key}
                  teamId={team.id}
                  teamName={team.name}
                />
              )}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      )}
    </SidebarMenuItem>
  );
}

/** The user's teams; each opens to its own tickets, projects, boards and repos. */
export function NavTeams({ workEnabled }: { workEnabled: boolean }) {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const { data: teams = [] } = useMyTeams(organization?.id ?? "");
  const { isAdmin } = useOrganizationPermission();
  const { data: layouts } = useNavLayouts(organization?.id ?? "");
  const [customizing, setCustomizing] = useState<{
    id: string;
    name: string;
  } | null>(null);
  if (!organization || teams.length === 0) return null;
  const { reposEnabled } = organization as { reposEnabled?: boolean };
  // Feature switches filter first; the team's saved layout then orders and
  // hides what is left — a switched-off page stays off.
  const featurePages = PAGES.filter(
    ({ key }) =>
      (key !== "projects" || workEnabled) && (key !== "repos" || reposEnabled),
  );
  return (
    <NavSection id="teams" label={t("navigation:sidebar.yourTeams")}>
      <SidebarMenu>
        {teams.map((team) => (
          <TeamItem
            key={team.id}
            organizationId={organization.id}
            organizationSlug={organization.slug}
            isAdmin={isAdmin}
            onCustomize={() => setCustomizing(team)}
            pages={applyNavLayout(
              featurePages,
              mergeNavLayout(TEAM_NAV_KEYS, layouts?.teams[team.id]),
            )}
            team={team}
          />
        ))}
      </SidebarMenu>
      {customizing && (
        <CustomizeSidebarDialog
          open
          onOpenChange={(next) => {
            if (!next) setCustomizing(null);
          }}
          organizationId={organization.id}
          groups={[{ keys: featurePages.map(({ key }) => key) }]}
          team={customizing}
        />
      )}
    </NavSection>
  );
}
