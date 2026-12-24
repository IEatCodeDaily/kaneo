import { Link } from "@tanstack/react-router";
import { Box, CircleDot, GitBranch, MoreHorizontal, SquareKanban } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DefaultAvatar } from "@/components/avatar/default-avatar";
import { CustomizeSidebarDialog } from "@/components/sidebar/customize-sidebar-dialog";
import {
  TEAM_NAV_KEYS,
  applyNavLayout,
  mergeNavLayout,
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
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { useMyTeams } from "@/hooks/queries/organization/use-my-teams";
import { useOrganizationPermission } from "@/hooks/use-organization-permission";
import {
  SIDEBAR_ACTIVE_PILL,
  SIDEBAR_ROUTES,
  useSidebarActive,
} from "@/hooks/use-sidebar-active";

const PAGES = [
  { key: "tickets", to: SIDEBAR_ROUTES.myTasks, icon: CircleDot },
  { key: "projects", to: SIDEBAR_ROUTES.projects, icon: Box },
  { key: "boards", to: SIDEBAR_ROUTES.orgIndex, icon: SquareKanban },
  { key: "repos", to: SIDEBAR_ROUTES.repos, icon: GitBranch },
] as const;

function TeamItem({
  team,
  pages,
  organizationSlug,
  isAdmin,
  onCustomize,
}: {
  team: { id: string; name: string };
  pages: (typeof PAGES)[number][];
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
  const layouts = useNavLayouts(organization?.id);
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
            organizationSlug={organization.slug}
            isAdmin={isAdmin}
            onCustomize={() => setCustomizing(team)}
            pages={applyNavLayout(
              featurePages,
              mergeNavLayout(
                TEAM_NAV_KEYS,
                layouts?.teams?.[team.id] ?? null,
              ),
            )}
            team={team}
          />
        ))}
      </SidebarMenu>
      {customizing && organization && (
        <CustomizeSidebarDialog
          open
          onOpenChange={(next) => {
            if (!next) setCustomizing(null);
          }}
          scope={{
            kind: "team",
            teamId: customizing.id,
            teamName: customizing.name,
          }}
          organizationId={organization.id}
        />
      )}
    </NavSection>
  );
}
