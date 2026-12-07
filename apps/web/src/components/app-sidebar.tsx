import { useNavigate } from "@tanstack/react-router";
import { BriefcaseBusiness, Library, Settings, Users } from "lucide-react";
import type * as React from "react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SidebarResizeHandle } from "@/components/common/sidebar-resize-handle";
import { NavBoards } from "@/components/nav-boards";
import { NavDashboards } from "@/components/nav-dashboards";
import { NavMain } from "@/components/nav-main";
import { NavRepos } from "@/components/nav-repos";
import { NavTables } from "@/components/nav-tables";
import { NavWork } from "@/components/nav-work";
import { OrgTeamSelector } from "@/components/org-team-selector";
import CreateOrganizationModal from "@/components/shared/modals/create-organization-modal";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { UserAvatar } from "@/components/user-avatar";
import { shortcuts } from "@/constants/shortcuts";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { useRegisterShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useRememberCurrentView } from "@/hooks/use-remembered-view";
import {
  SIDEBAR_ACTIVE_PILL,
  SIDEBAR_ROUTES,
  useSidebarActive,
} from "@/hooks/use-sidebar-active";
import { useUserWebSocket } from "@/hooks/use-user-websocket";
import { cn } from "@/lib/cn";
import Search from "./search";

function ResourceNavigation() {
  return (
    <>
      <NavBoards />
      <NavRepos />
      <NavTables />
      <NavDashboards />
    </>
  );
}
export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { toggleSidebar, state, isMobile } = useSidebar();
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const navigate = useNavigate();
  const { isActive } = useSidebarActive();
  const [mode, setMode] = useState<"work" | "resources">("work");
  const [createOpen, setCreateOpen] = useState(false);
  const [organizationMenuOpen, setOrganizationMenuOpen] = useState(false);
  const membersActive = organization
    ? isActive(SIDEBAR_ROUTES.members, { organizationSlug: organization.slug })
    : false;
  const settingsActive = isActive(SIDEBAR_ROUTES.settings);
  // On mobile the sheet is always expanded; `state` tracks the desktop preference.
  const isCollapsed = state === "collapsed" && !isMobile;
  const workEnabled = Boolean(
    (
      organization as
        | (typeof organization & { workEnabled?: boolean })
        | undefined
    )?.workEnabled,
  );
  const modeStorageKey = organization
    ? `kaneo:sidebar-mode:${organization.id}`
    : null;
  useEffect(() => {
    if (!modeStorageKey) return;
    const saved = sessionStorage.getItem(modeStorageKey);
    setMode(saved === "resources" ? "resources" : "work");
  }, [modeStorageKey]);
  const selectMode = (nextMode: "work" | "resources") => {
    setMode(nextMode);
    if (modeStorageKey) sessionStorage.setItem(modeStorageKey, nextMode);
  };
  useRememberCurrentView();
  useUserWebSocket();
  useRegisterShortcuts({
    sequentialShortcuts: {
      [shortcuts.organization.prefix]: {
        [shortcuts.organization.switch]: () => setOrganizationMenuOpen(true),
      },
    },
    modifierShortcuts: {
      [shortcuts.sidebar.prefix]: { [shortcuts.sidebar.toggle]: toggleSidebar },
    },
  });
  return (
    <Sidebar
      collapsible="icon"
      variant="inset"
      className="border-none pt-1.5"
      rail={
        <nav
          aria-label="Appbar"
          // KFL-422: the appbar is its own plane (--s-bar); the seam between the two
          // rails is the left edge of the navigation, so the rail draws no border
          className="flex h-full w-14 shrink-0 flex-col items-center gap-1 bg-(--s-bar) py-2"
        >
          {workEnabled &&
            (
              [
                ["work", BriefcaseBusiness, t("navigation:sidebar.work")],
                ["resources", Library, t("navigation:sidebar.resources")],
              ] as const
            ).map(([value, Icon, label]) => (
              <Button
                key={value}
                variant="ghost"
                size="icon-sm"
                className={`size-11 sm:size-11 md:size-10 ${SIDEBAR_ACTIVE_PILL}`}
                aria-label={label}
                title={label}
                aria-pressed={mode === value}
                data-active={mode === value}
                onClick={() => selectMode(value)}
              >
                <Icon />
              </Button>
            ))}
          <Button
            variant="ghost"
            size="icon-sm"
            className={`mt-auto size-11 ring-sidebar-ring sm:size-11 md:size-10 ${SIDEBAR_ACTIVE_PILL}`}
            aria-label={t("navigation:sidebar.settings")}
            title={t("navigation:sidebar.settings")}
            data-active={settingsActive}
            onClick={() =>
              navigate({ to: "/dashboard/settings/account/information" })
            }
          >
            <Settings />
          </Button>
          <UserAvatar />
        </nav>
      }
      {...props}
    >
      <SidebarHeader
        className={cn("pt-1 pb-1.5", isCollapsed && "items-center px-0")}
      >
        <div
          className={cn(
            "flex w-full items-center gap-1",
            isCollapsed ? "flex-col" : "flex-row",
          )}
          data-testid="sidebar-header"
        >
          <OrgTeamSelector
            open={organizationMenuOpen}
            onOpenChange={setOrganizationMenuOpen}
            onAddOrganization={() => setCreateOpen(true)}
          />
          <SidebarTrigger
            className={cn("shrink-0", !isCollapsed && "ml-auto")}
            data-testid="sidebar-toggle"
          />
        </div>
      </SidebarHeader>
      {/*
        better-layout: groups must be separated by more than the rhythm
        inside them. Rows sit on gap-0.5 (2px) and menus on gap-1 (4px),
        so the group rail needs gap-3 (12px) for the grouping to read as
        structure instead of noise. The pinned cluster (search + primary
        nav) is one unit: proximity beats sectioning for a toolbar, so it
        uses intra-group spacing internally and the rail only separates it
        from the real sections below.
      */}
      <SidebarContent className="gap-3 overflow-y-auto py-1">
        {/* Search is a toolbar for the pinned cluster, not a peer section:
            it shares NavMain's intra-group spacing; the rail gap still
            separates this cluster from Boards/Repos/Tables below. */}
        {/* Pinned cluster: search + primary nav stay fixed while the
            resource sections scroll under them. The navigation's plane
            (--s-side) hides rows scrolling past beneath the sticky block. */}
        <div className="sticky top-0 z-10 flex flex-col bg-(--s-side) pb-1">
          <Search />
          <NavMain />
        </div>
        {workEnabled && mode === "work" ? <NavWork /> : <ResourceNavigation />}
      </SidebarContent>
      <SidebarFooter
        className={cn("gap-0 px-1 pb-1", isCollapsed && "items-center px-0")}
      >
        <button
          type="button"
          aria-label="Members"
          className={cn(
            "flex cursor-pointer items-center gap-2 rounded-lg text-ui outline-hidden ring-sidebar-ring transition-colors duration-150 focus-visible:ring-2",
            SIDEBAR_ACTIVE_PILL,
            isCollapsed
              ? "size-7 justify-center"
              : "min-h-11 w-full px-2 sm:min-h-8",
          )}
          data-active={membersActive}
          onClick={() =>
            organization &&
            navigate({
              to: `/dashboard/organization/${organization.slug}/members`,
            })
          }
        >
          <Users className="size-4" />
          {!isCollapsed && <span>Members</span>}
        </button>
      </SidebarFooter>
      <CreateOrganizationModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
      />
      <SidebarResizeHandle />
    </Sidebar>
  );
}
