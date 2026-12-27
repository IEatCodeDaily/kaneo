import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, Clock } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RecentPagesDialog } from "@/components/recent-pages-dialog";
import { HOME_NAV_KEYS, mergeNavLayout } from "@/components/sidebar/nav-layout";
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
  useSidebarActive,
} from "@/hooks/use-sidebar-active";
import { recentRelativeTime } from "@/lib/recent-page";
import { useUserPreferencesStore } from "@/store/user-preferences";

/** The pages opened last, at the bottom of the Home panel. */
export function NavRecent() {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const navigate = useNavigate();
  const { isActive } = useSidebarActive();
  const recentOpen = useUserPreferencesStore((state) => state.recentOpen);
  const setRecentOpen = useUserPreferencesStore((state) => state.setRecentOpen);
  const [viewAllOpen, setViewAllOpen] = useState(false);
  const recentPages = useUserPreferencesStore((state) => state.recentPages);
  const recentPageLimit = useUserPreferencesStore(
    (state) => state.recentPageLimit,
  );
  const setRecentPageLimit = useUserPreferencesStore(
    (state) => state.setRecentPageLimit,
  );
  const { data: layouts } = useNavLayouts(organization?.id ?? "");
  const hidden = mergeNavLayout(HOME_NAV_KEYS, layouts?.me).some(
    (item) => item.key === "recent" && item.hidden,
  );
  if (!organization || hidden) return null;
  return (
    // Ten recent pages must not push the teams out of a low window.
    <SidebarMenu className="max-h-[40dvh] overflow-y-auto pb-1">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <SidebarMenuItem>
            <SidebarMenuButton
              aria-expanded={recentOpen}
              aria-label={t("navigation:sidebar.recent")}
              className="focus-visible:ring-inset"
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
                  {recentPages.slice(0, recentPageLimit).map((page, index) => (
                    <SidebarMenuSubItem
                      className={
                        index >= 3 ? "hidden min-[900px]:block" : undefined
                      }
                      key={page.pathname}
                    >
                      <SidebarMenuSubButton
                        className={`h-11 text-sm md:h-6.5 md:text-xs ${SIDEBAR_ACTIVE_PILL}`}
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
      <RecentPagesDialog open={viewAllOpen} onOpenChange={setViewAllOpen} />
    </SidebarMenu>
  );
}
