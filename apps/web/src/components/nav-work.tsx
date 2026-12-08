import { Link, useMatchRoute } from "@tanstack/react-router";
import { BarChart3, Eye, Goal } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { SIDEBAR_ACTIVE_PILL } from "@/hooks/use-sidebar-active";
import { NavProjects } from "./nav-projects";

const pages = [
  {
    key: "initiatives",
    to: "/dashboard/organization/$organizationSlug/initiatives",
    icon: Goal,
  },
  {
    key: "digest",
    to: "/dashboard/organization/$organizationSlug/digest",
    icon: BarChart3,
  },
] as const;

export function NavWork() {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const matchRoute = useMatchRoute();
  const { isMobile, setOpenMobile } = useSidebar();
  if (!organization) return null;
  const params = { organizationSlug: organization.slug };
  return (
    <>
      <SidebarGroup className="p-2 pb-0">
        {/* KFL-422: the group is named under a hairline, in the muted tone (the
            mock's .sec) */}
        <SidebarGroupLabel className="rounded-none border-t border-(--line) font-semibold text-muted-foreground">
          {t("navigation:sidebar.work")}
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu className="gap-0.5">
            {pages.map(({ key, to, icon: Icon }) => (
              <SidebarMenuItem key={key}>
                <SidebarMenuButton
                  render={
                    <Link
                      to={to}
                      params={params}
                      onClick={() => isMobile && setOpenMobile(false)}
                    />
                  }
                  isActive={Boolean(matchRoute({ to, params, fuzzy: true }))}
                  className={SIDEBAR_ACTIVE_PILL}
                  tooltip={t(`work:${key}`)}
                >
                  <Icon strokeWidth={1.5} />
                  <span>{t(`work:${key}`)}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
            <SidebarMenuItem>
              <SidebarMenuButton
                aria-disabled="true"
                className="text-muted-foreground" // KFL-422: at 60% on the dark navigation the label was close to unreadable
                tooltip={`Views — ${t("navigation:sidebar.comingSoon")}`}
              >
                <Eye strokeWidth={1.5} />
                <span className="flex-1">Views</span>
                <span className="rounded-sm bg-sidebar-accent px-1 text-xs text-sidebar-accent-foreground uppercase tracking-wide">
                  {t("navigation:sidebar.soon")}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
      <NavProjects />
    </>
  );
}
