import { Link } from "@tanstack/react-router";
import { Box, CircleDot, GitBranch, SquareKanban } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DefaultAvatar } from "@/components/avatar/default-avatar";
import {
  NavCaret,
  NavSection,
  useNavDisclosure,
} from "@/components/sidebar/nav-section";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { useMyTeams } from "@/hooks/queries/organization/use-my-teams";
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
}: {
  team: { id: string; name: string };
  pages: (typeof PAGES)[number][];
  organizationSlug: string;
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
  if (!organization || teams.length === 0) return null;
  const { reposEnabled } = organization as { reposEnabled?: boolean };
  const pages = PAGES.filter(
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
            pages={pages}
            team={team}
          />
        ))}
      </SidebarMenu>
    </NavSection>
  );
}
