export type ProjectProgress = {
  completed: number;
  eligible: number;
  percent: number | null;
};

/** What the project page reads of a project row. The Ledger list replaced the row component. */
export type ProjectRowData = {
  id: string;
  slug: string;
  name: string;
  summary: string;
  status: "planned" | "started" | "completed" | "canceled";
  priority: string | null;
  leadUserName: string | null;
  leadTeamName: string | null;
  startDate: string | null;
  targetDate: string | null;
  archivedAt: string | null;
  progress: ProjectProgress;
  health: null;
};
