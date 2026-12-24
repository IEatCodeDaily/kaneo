import { useNavigate } from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Clock,
  Inbox,
  SlidersHorizontal,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import InboxUnreadBadge from "@/components/inbox-unread-badge";
import MyTasksCountBadge from "@/components/my-tasks-count-badge";
import { RecentPagesDialog } from "@/components/recent-pages-dialog";
import { Button } from "@/components/ui/button";
import { CustomizeSidebarDialog } from "@/components/sidebar/customize-sidebar-dialog";
import { HOME_NAV_KEYS, applyNavLayout, mergeNavLayout } from "@/components/sidebar/nav-layout";
import { useNavLayouts } from "@/components/sidebar/use-nav-layout";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import {
  SIDEBAR_ACTIVE_PILL,
  SIDEBAR_ROUTES,
  useSidebarActive,
} from "@/hooks/use-sidebar-active";
import { recentRelativeTime } from "@/lib/recent-page";
import { useUserPreferencesStore } from "@/store/user-preferences";

export function NavMain() {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const navigate = useNavigate();
  const { isActive, team } = useSidebarActive();
  const recentOpen = useUserPreferencesStore((state) => state.recentOpen);
  const setRecentOpen = useUserPreferencesStore((state) => state.setRecentOpen);
  const [viewAllOpen, setViewAllOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const recentPages = useUserPreferencesStore((state) => state.recentPages);
  const recentPageLimit = useUserPreferencesStore(
    (state) => state.recentPageLimit,
  );
  const setRecentPageLimit = useUserPreferencesStore(
    (state) => state.setRecentPageLimit,
  );
  // The saved layout orders and hides the personal rows (and the workspace
  // pages below); nothing saved yet is the plain default order.
  const layouts = useNavLayouts(organization?.id);
  const layout = mergeNavLayout(HOME_NAV_KEYS, layouts?.me ?? null);
  if (!organization) return null;
  const orgParams = { organizationSlug: organization.slug };
  const inboxUrl = `/dashboard/organization/${organization.slug}/inbox`;
  const ticketsUrl = `/dashboard/organization/${organization.slug}/my-tasks`;
  const primary = [
    {
      key: "inbox",
      label: t("navigation:sidebar.inbox"),
      icon: Inbox,
      url: inboxUrl,
      pattern: SIDEBAR_ROUTES.inbox,
      badge: <InboxUnreadBadge />,
    },
    {
      key: "myTasks",
      label: t("navigation:sidebar.myTasks"),
      icon: CircleCheck,
      url: ticketsUrl,
      pattern: SIDEBAR_ROUTES.myTasks,
      badge: <MyTasksCountBadge organizationId={organization.id} />,
    },
  ];
  const primaryRows: Array<{ key: string; node: ReactNode }> = primary.map(
    ({ key, label, icon: Icon, url, pattern, badge }) => ({
      key,
      node: (
        <SidebarMenuItem key={key}>
          <SidebarMenuButton
            className={SIDEBAR_ACTIVE_PILL}
            isActive={!team && isActive(pattern, orgParams)}
            onClick={() => navigate({ to: url })}
            tooltip={label}
          >
            <Icon />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span
              className="ml-auto flex shrink-0 items-center justify-end gap-2"
              data-slot="nav-trailing"
              data-testid={url === inboxUrl ? "inbox-count-column" : undefined}
            >
              {badge}
              <span className="w-4 shrink-0" />
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ),
    }),
  );
  primaryRows.push({
    key: "recent",
    node: (
      <ContextMenu key="recent">
        <ContextMenuTrigger asChild>
          <SidebarMenuItem>
            <SidebarMenuButton
              aria-expanded={recentOpen}
              aria-label={t("navigation:sidebar.recent")}
              onClick={() => setRecentOpen(!recentOpen)}
            >
              <Clock />
              <span className="min-w-0 flex-1 truncate">
                {t("navigation:sidebar.recent")}
              </span>
              <span
                className="ml-auto flex shrink-0 items-center justify-end gap-2"
                data-slot="nav-trailing"
              >
                <span
                  className="flex w-4 shrink-0 justify-center [&>svg]:size-3"
                  data-testid="recent-chevron-column"
                >
                  {recentOpen ? <ChevronDown /> : <ChevronRight />}
                </span>
              </span>
            </SidebarMenuButton>
            {recentOpen &&
              (recentPages.length === 0 ? (
                <p className="px-2 py-1 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
                  {" "}
                  {t("navigation:sidebar.recentEmpty")}
                </p>
              ) : (
                <SidebarMenuSub>
                  {recentPages
                    .slice(0, recentPageLimit)
                    .map((page, index) => (
                      <SidebarMenuSubItem
                        className={
                          index >= 3
                            ? "hidden min-[900px]:block"
                            : undefined
                        }
                        key={page.pathname}
                      >
                        <SidebarMenuSubButton
                          className={`h-7 text-ui ${SIDEBAR_ACTIVE_PILL}`}
                          isActive={isActive(page.pathname, undefined, {
                            exact: true,
                          })}
                          onClick={() => navigate({ to: page.pathname })}
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {page.label}
                          </span>
                          {page.detail ? (
                            <span className="max-w-20 shrink-0 truncate rounded-sm bg-muted px-1 text-xs text-muted-foreground">
                              {page.detail}
                            </span>
                          ) : null}
                          <span className="text-muted-foreground">
                            {recentRelativeTime(page.openedAt)}
                          </span>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    ))}
                </SidebarMenuSub>
              ))}
          </SidebarMenuItem>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-48">
          <ContextMenuGroup>
            <ContextMenuLabel>
              {t("navigation:sidebar.recentShowLatest")}
            </ContextMenuLabel>
            <ContextMenuRadioGroup
              value={String(recentPageLimit)}
              onValueChange={(value) => setRecentPageLimit(Number(value))}
            >
              {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((limit) => (
                <ContextMenuRadioItem key={limit} value={String(limit)}>
                  {limit}
                </ContextMenuRadioItem>
              ))}
            </ContextMenuRadioGroup>
          </ContextMenuGroup>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => setViewAllOpen(true)}>
            {t("navigation:sidebar.recentViewAll")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    ),
  });
  const rows = applyNavLayout(primaryRows, layout);
  return (
    <SidebarGroup className="px-2 py-0">
      <SidebarGroupContent>
        <div className="mb-1 flex justify-end group-data-[collapsible=icon]:hidden">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("navigation:sidebar.customizeSidebar")}
            title={t("navigation:sidebar.customizeSidebar")}
            onClick={() => setCustomizeOpen(true)}
          >
            <SlidersHorizontal className="size-3.5" />
          </Button>
        </div>
        <SidebarMenu>
          {rows.map((row) => row.node)}
          <RecentPagesDialog open={viewAllOpen} onOpenChange={setViewAllOpen} />
        </SidebarMenu>
      </SidebarGroupContent>
      <CustomizeSidebarDialog
        open={customizeOpen}
        onOpenChange={setCustomizeOpen}
        scope={{ kind: "me" }}
        organizationId={organization.id}
      />
    </SidebarGroup>
  );
}
