import { Effect } from "effect";
import { listProjectTicketsEffect } from "../project-projection";

/** List Board-viewable scoped ticket projections and requester-filtered progress. */
export const listProjectTicketsCtrlEffect = listProjectTicketsEffect;

/** Promise boundary (same signature as before the migration). */
export const listProjectTicketsCtrl = (
  organizationId: string,
  projectId: string,
  userId: string,
) =>
  Effect.runPromise(
    listProjectTicketsCtrlEffect(organizationId, projectId, userId),
  );

export default listProjectTicketsCtrl;
