import { Effect } from "effect";
import { listProjectMilestonesEffect } from "../project-projection";

/** List requester-filtered Project Milestones with derived progress. */
export const listProjectMilestonesCtrlEffect = listProjectMilestonesEffect;

/** Promise boundary (same signature as before the migration). */
const listProjectMilestonesCtrl = (
  organizationId: string,
  projectId: string,
  userId: string,
) =>
  Effect.runPromise(
    listProjectMilestonesCtrlEffect(organizationId, projectId, userId),
  );

export default listProjectMilestonesCtrl;
