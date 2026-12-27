import { useNavigate } from "@tanstack/react-router";
import { CircleCheck, Inbox } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import InboxUnreadBadge from "@/components/inbox-unread-badge";
import MyTasksCountBadge from "@/components/my-tasks-count-badge";
import {
  applyNavLayout,
  HOME_NAV_KEYS,
  mergeNavLayout,
} from "@/components/sidebar/nav-layout";
import { useNavLayouts } from "@/components/sidebar/use-nav-layout";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import {
  SIDEBAR_ACTIVE_PILL,
  SIDEBAR_ROUTES,
  useSidebarActive,
} from "@/hooks/use-sidebar-active";

export function NavMain() {
  const { t } = useTranslation();
  const { data: organization } = useActiveOrganization();
  const navigate = useNavigate();
  const { isActive, team } = useSidebarActive();
  // The saved layout orders and hides the personal rows (and the workspace
  // pages below); nothing saved yet is the plain default order.
  const { data: layouts } = useNavLayouts(organization?.id ?? "");
  const layout = mergeNavLayout(HOME_NAV_KEYS, layouts?.me);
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
  const rows = applyNavLayout(primaryRows, layout);
  return (
    <SidebarGroup className="px-2 py-0">
      <SidebarGroupContent>
        <SidebarMenu>{rows.map((row) => row.node)}</SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
