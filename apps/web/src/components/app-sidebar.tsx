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
import { NavRecent } from "@/components/nav-recent";
import { NavRepos } from "@/components/nav-repos";
import { NavTables } from "@/components/nav-tables";
import { NavTeams } from "@/components/nav-teams";
import { NavWork } from "@/components/nav-work";
import { OrgTeamSelector } from "@/components/org-team-selector";
import { SavedSearchPanel } from "@/components/search-page/saved-search-panel";
import CreateOrganizationModal from "@/components/shared/modals/create-organization-modal";
import { CustomizeSidebarButton } from "@/components/sidebar/customize-sidebar-dialog";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import { UserAvatar } from "@/components/user-avatar";
import { shortcuts } from "@/constants/shortcuts";
import useGetUnreadNotificationCount from "@/hooks/queries/notification/use-get-unread-notification-count";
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

type SidebarPanel = "home" | "resources" | "search";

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

/** One board, repo, table or dashboard: people open these from either panel. */
const ITEM_ROUTES = [
  SIDEBAR_ROUTES.board,
  SIDEBAR_ROUTES.repo,
  SIDEBAR_ROUTES.table,
  SIDEBAR_ROUTES.dashboard,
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

function storedPanel(key: string | null): SidebarPanel | null {
  const stored = key && sessionStorage.getItem(key);
  return stored === "resources" || stored === "home" ? stored : null;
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
  const { toggleSidebar } = useSidebar();
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const navigate = useNavigate();
  const { isActive, team } = useSidebarActive();
  const { data: unread } = useGetUnreadNotificationCount();
  // The search page owns its own side panel (saved searches, KFL-445); the
  // app bar's Search icon opens the page, Ctrl/Cmd K keeps the palette.
  const searchActive = organization
    ? isActive(SIDEBAR_ROUTES.search, {
        organizationSlug: organization.slug,
      })
    : false;
  // The panel follows the page; one open item (a board, a repo) and pages that
  // belong to neither (a ticket, settings) keep the last one. A list narrowed
  // to a team was opened from that team, under Home.
  const itemOpen = ITEM_ROUTES.some((route) => isActive(route));
  const fallbackPanel = itemOpen ? "resources" : "home";
  const routePanel: SidebarPanel | null = searchActive
    ? "search"
    : team || HOME_ROUTES.some((route) => isActive(route))
      ? "home"
      : !itemOpen &&
          (RESOURCE_ROUTES.some((route) => isActive(route)) ||
            isActive(SIDEBAR_ROUTES.orgIndex, undefined, { exact: true }))
        ? "resources"
        : null;
  const panelStorageKey = organization
    ? `kaneo:sidebar-mode:${organization.id}`
    : null;
  // Read at once: every page mounts its own sidebar, so an effect would first
  // draw (and load) the other panel.
  const readPanel = () =>
    routePanel ?? storedPanel(panelStorageKey) ?? fallbackPanel;
  const [lastPanel, setPanel] = useState<SidebarPanel>(readPanel);
  // The same goes for a reload, where the organization arrives later. Until
  // then no panel is known, so none is drawn.
  const [panelKey, setPanelKey] = useState(panelStorageKey);
  if (panelKey !== panelStorageKey) {
    setPanelKey(panelStorageKey);
    setPanel(readPanel());
  }
  const panel = panelStorageKey ? lastPanel : null;
  const [createOpen, setCreateOpen] = useState(false);
  const [organizationMenuOpen, setOrganizationMenuOpen] = useState(false);
  const membersActive = organization
    ? isActive(SIDEBAR_ROUTES.members, { organizationSlug: organization.slug })
    : false;
  const settingsActive = isActive(SIDEBAR_ROUTES.settings);
  const workEnabled = Boolean(
    (
      organization as
        | (typeof organization & { workEnabled?: boolean })
        | undefined
    )?.workEnabled,
  );
  useEffect(() => {
    if (!panelStorageKey) return;
    const next = routePanel ?? storedPanel(panelStorageKey) ?? fallbackPanel;
    setPanel(next);
    // "search" is route-derived only: leaving the page must not restore it.
    if (next !== "search") sessionStorage.setItem(panelStorageKey, next);
  }, [fallbackPanel, panelStorageKey, routePanel]);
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
      collapsible="offcanvas"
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
            data-active={searchActive}
            onClick={() => {
              if (organization)
                navigate({
                  to: `/dashboard/organization/${organization.slug}/search`,
                });
            }}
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
      <SidebarHeader className="pt-1 pb-1.5">
        <div
          className="flex w-full flex-row items-center gap-1"
          data-testid="sidebar-header"
        >
          <h2 className="min-w-0 flex-1 truncate px-2 font-semibold text-foreground text-sm">
            {panel === "search"
              ? t("organization:search.pageTitle")
              : panel === "home"
                ? t("home:title")
                : panel && t("navigation:sidebar.resources")}
          </h2>
          {panel === "home" && (
            <CustomizeSidebarButton workEnabled={workEnabled} />
          )}
          <CreateTicketButton />
        </div>
      </SidebarHeader>
      {/* Groups sit 16px apart: far more than the 1px between rows, so the
          grouping reads as structure. */}
      <SidebarContent className="gap-4 overflow-y-auto py-1">
        {panel === "search" ? (
          <SavedSearchPanel />
        ) : panel === "home" ? (
          <>
            <NavMain />
            <NavWork workEnabled={workEnabled} />
            <NavTeams workEnabled={workEnabled} />
          </>
        ) : (
          panel && <ResourceNavigation />
        )}
      </SidebarContent>
      <SidebarFooter className="gap-0">
        {panel === "home" && <NavRecent />}
        <button
          type="button"
          aria-label="Members"
          className={cn(
            "flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-2 font-medium text-sm outline-hidden ring-sidebar-ring transition-colors duration-150 focus-visible:ring-2 md:min-h-6.5 md:text-xs",
            SIDEBAR_ACTIVE_PILL,
          )}
          data-active={membersActive}
          onClick={() =>
            organization &&
            navigate({
              to: `/dashboard/organization/${organization.slug}/members`,
            })
          }
        >
          <Users className="size-3.5" strokeWidth={2.25} />
          <span>Members</span>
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
