import { Effect } from "effect";
import { projectInitiatives } from "../../initiative/projection";
import { listProjectMilestonesMapEffect } from "../project-projection";
import { listProjectsEffect } from "./list-projects";

/**
 * The projects list the Ledger page reads: each visible project with the
 * initiative it sits in and its next milestone (the first one not completed,
 * by rank). Initiatives and milestones are loaded once for all projects, so
 * the sidebar, which shares `listProjects`, pays for neither.
 */
export const listProjectLedgerEffect = Effect.fn("project.ledger")(function* (
  organizationId: string,
  userId: string,
  includeArchived = false,
) {
  const projects = yield* listProjectsEffect(
    organizationId,
    userId,
    includeArchived,
  );
  const ids = projects.map((project) => project.id);
  const initiatives = yield* Effect.promise(() =>
    projectInitiatives(organizationId, ids, userId),
  );
  const milestones = yield* listProjectMilestonesMapEffect(
    organizationId,
    ids,
    userId,
  );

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
});

/** Promise boundary (same signature as before the migration). */
const listProjectLedger = (
  organizationId: string,
  userId: string,
  includeArchived = false,
) =>
  Effect.runPromise(
    listProjectLedgerEffect(organizationId, userId, includeArchived),
  );

export default listProjectLedger;
