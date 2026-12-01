import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type ProjectTabsProps = {
  organizationSlug: string;
  projectSlug: string;
  active: "overview" | "tickets";
  /** How many tickets the project holds, said beside the tab's word. */
  ticketCount?: number;
};

const overviewRoute =
  "/dashboard/organization/$organizationSlug/projects/$projectSlug";

/**
 * Project-local navigation in the Work pages' tab grammar: Overview (root) and
 * Tickets. Route links, so alias replacement is preserved — the canonical
 * `projectSlug` is the already-resolved one — and the open one is marked.
 */
export function ProjectTabs({
  organizationSlug,
  projectSlug,
  active,
  ticketCount,
}: ProjectTabsProps) {
  const { t } = useTranslation();
  const params = { organizationSlug, projectSlug };
  return (
    <Tabs value={active}>
      <TabsList variant="underline">
        <TabsTrigger
          value="overview"
          nativeButton={false}
          render={<Link to={overviewRoute} params={params} />}
        >
          {t("work:tabOverview")}
        </TabsTrigger>
        <TabsTrigger
          value="tickets"
          nativeButton={false}
          render={<Link to={`${overviewRoute}/tickets`} params={params} />}
        >
          {t("work:tickets")}
          {ticketCount !== undefined && (
            <span className="ml-1 text-xs text-muted-foreground tabular-nums">
              {ticketCount}
            </span>
          )}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

export default ProjectTabs;
