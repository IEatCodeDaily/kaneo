import type { ReactNode } from "react";
import {
  HeaderPath,
  type HeaderPathItem,
} from "@/components/common/header-path";
import Layout from "@/components/common/layout";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import useActiveOrganization from "@/hooks/queries/organization/use-active-organization";
import { useMyTeams } from "@/hooks/queries/organization/use-my-teams";
import { useSidebarActive } from "@/hooks/use-sidebar-active";
import { cn } from "@/lib/cn";

type OrganizationLayoutProps = {
  title: string;
  /**
   * The open item's path, cut at what is open: Context, then the names of the
   * open item and its parents. A page that passes one loses the default
   * "organization › title".
   */
  path?: HeaderPathItem[];
  headerNavigation?: ReactNode;
  headerActions?: ReactNode;
  hideMobileUserFab?: boolean;
  children: ReactNode;
  onCreateBoard?: () => void;
  className?: string;
};

export default function OrganizationLayout({
  title,
  path,
  headerNavigation,
  headerActions,
  hideMobileUserFab,
  children,
  className,
}: OrganizationLayoutProps) {
  const { data: organization } = useActiveOrganization();
  const { team } = useSidebarActive();
  const { data: teams } = useMyTeams(organization?.id ?? "", Boolean(team));
  const teamName = teams?.find(({ id }) => id === team)?.name;

  return (
    <Layout hideMobileUserFab={hideMobileUserFab}>
      <Layout.Header>
        <div className="@container/toolbar flex w-full min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            {/*
              The breadcrumb is the only expendable element in this row: on a
              phone the organization name plus page title can consume the width
              the tab group needs, which previously let header actions paint
              over the tabs. Allow it to shrink and truncate, and drop the
              organization crumb below `sm` where space is tightest.
            */}
            {path?.length ? (
              <HeaderPath path={path} />
            ) : (
              <Breadcrumb className="flex h-8 min-w-0 shrink items-center gap-1 overflow-hidden text-xs">
                <BreadcrumbList className="flex-nowrap">
                  <BreadcrumbItem className="hidden sm:inline-flex">
                    <BreadcrumbLink href="/">
                      <span className="text-xs font-normal text-card-foreground">
                        {organization?.name}
                      </span>
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator className="hidden sm:block" />
                  {teamName && (
                    <>
                      <BreadcrumbItem className="min-w-0">
                        <span className="block truncate text-xs font-normal text-card-foreground">
                          {teamName}
                        </span>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator />
                    </>
                  )}
                  <BreadcrumbItem className="min-w-0">
                    <span
                      className="block truncate text-xs font-normal text-card-foreground"
                      title={title}
                    >
                      {title}
                    </span>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            )}
            {headerNavigation}
          </div>
          <div
            className={`${cn("flex shrink-0 items-center gap-1.5", className)}`}
          >
            {headerActions}
          </div>
        </div>
      </Layout.Header>
      <Layout.Content>{children}</Layout.Content>
    </Layout>
  );
}
