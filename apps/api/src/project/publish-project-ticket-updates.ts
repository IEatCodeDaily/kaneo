import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { projectTable, projectTicketTable } from "../database/schema";
import { Database } from "../database/service";
import { publishEvent } from "../events";

/** Projects that have scoped the given task, with their organization. */
export const getProjectTicketMembershipsEffect = Effect.fn(
  "project.ticketMemberships",
)(function* (taskId: string) {
  const database = yield* Database;
  const memberships = yield* database.query((db) =>
    db
      .select({
        projectId: projectTicketTable.projectId,
        organizationId: projectTable.organizationId,
      })
      .from(projectTicketTable)
      .innerJoin(
        projectTable,
        eq(projectTicketTable.projectId, projectTable.id),
      )
      .where(eq(projectTicketTable.taskId, taskId)),
  );
  return memberships;
});

/** Promise boundary (same signature as before the migration). */
export const getProjectTicketMemberships = (taskId: string) =>
  Effect.runPromise(getProjectTicketMembershipsEffect(taskId));

/**
 * Fan `project.updated` out to every Project that has scoped the given task.
 *
 * Task lifecycle mutations (status, archive, delete, restore, permanent
 * delete, move) change a scoped ticket's progress eligibility or completion,
 * so each affected Project must refresh its derived progress and ticket list
 * in other tabs/clients. No ticket payload is broadcast — the client refetches
 * through the authorization-filtered Project API.
 */
export const publishProjectTicketUpdatesEffect = Effect.fn(
  "project.publishTicketUpdates",
)(function* (taskId: string) {
  const memberships = yield* getProjectTicketMembershipsEffect(taskId);
  for (const membership of memberships) {
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("project.updated", {
          organizationId: membership.organizationId,
          projectId: membership.projectId,
        }),
      ),
    );
  }
});

/** Promise boundary (same signature as before the migration). */
export const publishProjectTicketUpdates = (taskId: string) =>
  Effect.runPromise(publishProjectTicketUpdatesEffect(taskId));
