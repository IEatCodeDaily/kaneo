import { Link } from "@tanstack/react-router";
import { Box, ChartNoAxesColumn, Flag, House } from "lucide-react";
import { useTranslation } from "react-i18next";
import { NavSection } from "@/components/sidebar/nav-section";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import {
  SIDEBAR_ACTIVE_PILL,
  SIDEBAR_ROUTES,
  useSidebarActive,
} from "@/hooks/use-sidebar-active";

const PAGES = [
  { key: "overview", to: SIDEBAR_ROUTES.home, icon: House },
  { key: "initiatives", to: SIDEBAR_ROUTES.initiatives, icon: Flag },
  { key: "projects", to: SIDEBAR_ROUTES.projects, icon: Box },
  { key: "digest", to: SIDEBAR_ROUTES.digest, icon: ChartNoAxesColumn },
] as const;

/** Pages about the whole organization. Without the Work feature only Overview is left. */
export function NavWork({ workEnabled }: { workEnabled: boolean }) {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const { isActive, team } = useSidebarActive();
  const { isMobile, setOpenMobile } = useSidebar();
  if (!organization) return null;
  const params = { organizationSlug: organization.slug };
  return (
    <NavSection id="workspace" label={t("navigation:sidebar.workspace")}>
      <SidebarMenu>
        {PAGES.filter(({ key }) => workEnabled || key === "overview").map(
          ({ key, to, icon: Icon }) => (
            <SidebarMenuItem key={key}>
              <SidebarMenuButton
                className={SIDEBAR_ACTIVE_PILL}
                // A team's own page lights the row under that team instead.
                isActive={!team && isActive(to, params)}
                render={
                  <Link
                    to={to}
                    params={params}
                    onClick={() => isMobile && setOpenMobile(false)}
                  />
                }
              >
                <Icon />
                <span>{t(`navigation:sidebar.${key}`)}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ),
        )}
      </SidebarMenu>
    </NavSection>
  );
}
