import { useNavigate } from "@tanstack/react-router";
import { House, Library, Search, Settings, Users } from "lucide-react";
import type * as React from "react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SidebarResizeHandle } from "@/components/common/sidebar-resize-handle";
import { CreateTicketButton } from "@/components/create-ticket-button";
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
import useGetUnreadNotificationCount from "@/hooks/queries/notification/use-get-unread-notification-count";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import {
  getModifierKeyText,
  useRegisterShortcuts,
} from "@/hooks/use-keyboard-shortcuts";
import { useRememberCurrentView } from "@/hooks/use-remembered-view";
import {
  SIDEBAR_ACTIVE_PILL,
  SIDEBAR_ROUTES,
  useSidebarActive,
} from "@/hooks/use-sidebar-active";
import { useUserWebSocket } from "@/hooks/use-user-websocket";
import { cn } from "@/lib/cn";
import { useCommandPaletteStore } from "@/store/command-palette";

type SidebarPanel = "home" | "resources";

const HOME_ROUTES = [
  SIDEBAR_ROUTES.home,
  SIDEBAR_ROUTES.inbox,
  SIDEBAR_ROUTES.myTasks,
  SIDEBAR_ROUTES.initiatives,
  SIDEBAR_ROUTES.digest,
  SIDEBAR_ROUTES.projects,
];
const RESOURCE_ROUTES = [
  SIDEBAR_ROUTES.boards,
  SIDEBAR_ROUTES.repos,
  SIDEBAR_ROUTES.tables,
  SIDEBAR_ROUTES.dashboards,
];

function AppbarButton({
  label,
  hint,
  className,
  ...props
}: React.ComponentProps<typeof Button> & { label: string; hint?: string }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn(
        "relative size-11 ring-sidebar-ring sm:size-11 md:size-8",
        SIDEBAR_ACTIVE_PILL,
        className,
      )}
      aria-label={label}
      title={hint ? `${label} (${hint})` : label}
      {...props}
    />
  );
}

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
  const { data: unread } = useGetUnreadNotificationCount();
  const openPalette = useCommandPaletteStore((store) => store.setOpen);
  // The panel follows the page; pages that belong to neither (a ticket,
  // settings) keep the last one.
  const routePanel: SidebarPanel | null =
    RESOURCE_ROUTES.some((route) => isActive(route)) ||
    isActive(SIDEBAR_ROUTES.orgIndex, undefined, { exact: true })
      ? "resources"
      : HOME_ROUTES.some((route) => isActive(route))
        ? "home"
        : null;
  const [panel, setPanel] = useState<SidebarPanel>(routePanel ?? "home");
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
  const panelStorageKey = organization
    ? `kaneo:sidebar-mode:${organization.id}`
    : null;
  useEffect(() => {
    if (!panelStorageKey) return;
    const next =
      routePanel ??
      (sessionStorage.getItem(panelStorageKey) === "resources"
        ? "resources"
        : "home");
    setPanel(next);
    sessionStorage.setItem(panelStorageKey, next);
  }, [panelStorageKey, routePanel]);
  const selectPanel = (next: SidebarPanel) => {
    setPanel(next);
    if (panelStorageKey) sessionStorage.setItem(panelStorageKey, next);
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
          className="flex h-full w-12 shrink-0 flex-col items-center gap-1 bg-sidebar py-2"
        >
          <OrgTeamSelector
            open={organizationMenuOpen}
            onOpenChange={setOrganizationMenuOpen}
            onAddOrganization={() => setCreateOpen(true)}
          />
          <AppbarButton
            label={t("home:title")}
            aria-pressed={panel === "home"}
            data-active={panel === "home"}
            onClick={() => {
              selectPanel("home");
              if (organization)
                navigate({
                  to: `/dashboard/organization/${organization.slug}/home`,
                });
            }}
          >
            <House />
            {(unread?.count ?? 0) > 0 && (
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 size-2 rounded-full bg-info"
                data-testid="appbar-unread-dot"
              />
            )}
          </AppbarButton>
          <AppbarButton
            label={t("navigation:commandPalette.search")}
            hint={`${getModifierKeyText()} K`}
            onClick={() => openPalette(true)}
          >
            <Search />
          </AppbarButton>
          <AppbarButton
            label={t("navigation:sidebar.resources")}
            aria-pressed={panel === "resources"}
            data-active={panel === "resources"}
            onClick={() => selectPanel("resources")}
          >
            <Library />
          </AppbarButton>
          <AppbarButton
            label={t("navigation:sidebar.settings")}
            className="mt-auto"
            data-active={settingsActive}
            onClick={() =>
              navigate({ to: "/dashboard/settings/account/information" })
            }
          >
            <Settings />
          </AppbarButton>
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
          {!isCollapsed && (
            <h2 className="min-w-0 flex-1 truncate px-2 font-semibold text-foreground text-sm">
              {panel === "home"
                ? t("home:title")
                : t("navigation:sidebar.resources")}
            </h2>
          )}
          <CreateTicketButton />
          <SidebarTrigger className="shrink-0" data-testid="sidebar-toggle" />
        </div>
      </SidebarHeader>
      {/* Groups sit 12px apart: more than the 2-4px rhythm inside them, so the
          grouping reads as structure. */}
      <SidebarContent className="gap-3 overflow-y-auto py-1">
        {panel === "home" ? (
          <>
            <NavMain />
            {workEnabled && <NavWork />}
          </>
        ) : (
          <ResourceNavigation />
        )}
      </SidebarContent>
      <SidebarFooter
        className={cn("gap-0 px-1 pb-1", isCollapsed && "items-center px-0")}
      >
        <button
          type="button"
          aria-label="Members"
          className={cn(
            "flex cursor-pointer items-center gap-2 rounded-lg text-xs outline-hidden ring-sidebar-ring transition-colors duration-150 focus-visible:ring-2",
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
