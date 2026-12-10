import { projectInitiatives } from "../../initiative/projection";
import { listProjectMilestonesMap } from "../project-projection";
import listProjects from "./list-projects";

/**
 * The projects list the Ledger page reads: each visible project with the
 * initiative it sits in and its next milestone (the first one not completed,
 * by rank). Initiatives and milestones are loaded once for all projects, so
 * the sidebar, which shares `listProjects`, pays for neither.
 */
async function listProjectLedger(
  organizationId: string,
  userId: string,
  includeArchived = false,
) {
  const projects = await listProjects(organizationId, userId, includeArchived);
  const ids = projects.map((project) => project.id);
  const [initiatives, milestones] = await Promise.all([
    projectInitiatives(organizationId, ids, userId),
    listProjectMilestonesMap(organizationId, ids, userId),
  ]);

  return projects.map((project) => {
    const next = milestones.get(project.id)?.find((m) => !m.completedAt);
    return {
      ...project,
      initiative: initiatives.get(project.id) ?? null,
      nextMilestone: next
        ? {
            id: next.id,
            name: next.name,
            targetDate: next.targetDate,
            progress: next.progress,
          }
        : null,
    };
  });
}

export default listProjectLedger;
