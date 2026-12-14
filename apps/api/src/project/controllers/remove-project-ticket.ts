import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import {
  boardTable,
  projectTable,
  projectTicketTable,
  taskTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { getResourcePrivilege, privilegeAllows } from "../../resource-access";
import {
  ProjectMembershipNotFoundError,
  ProjectNotFoundError,
  ProjectTaskNotFoundError,
} from "../errors";

/**
 * Remove a ticket from a Project. Only the association row is ever touched —
 * never the Task or its Board metadata. Absent membership returns 404 so the
 * operation is idempotent. Typed failures ride out of the tx callback as
 * `{ ok: false, reason }` flags, so they never throw through the callback.
 */
export const removeProjectTicketEffect = Effect.fn("project.removeTicket")(
  function* ({
    projectId,
    taskId,
    userId,
  }: {
    projectId: string;
    taskId: string;
    userId: string;
  }) {
    const database = yield* Database;
    const outcome = yield* database.query((db) =>
      db.transaction(
        async (
          tx,
        ): Promise<
          | { ok: true; organizationId: string }
          | { ok: false; reason: "project" | "task" | "membership" }
        > => {
          const [project] = await tx
            .select({
              id: projectTable.id,
              organizationId: projectTable.organizationId,
            })
            .from(projectTable)
            .where(eq(projectTable.id, projectId))
            .limit(1);
          if (!project) {
            return { ok: false, reason: "project" };
          }

          const [task] = await tx
            .select({
              boardId: taskTable.boardId,
              boardOrganizationId: boardTable.organizationId,
            })
            .from(taskTable)
            .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
            .where(eq(taskTable.id, taskId))
            .limit(1);
          if (!task) {
            return { ok: false, reason: "task" };
          }

          const privilege = await getResourcePrivilege({
            organizationId: task.boardOrganizationId,
            resourceType: "board",
            resourceId: task.boardId,
            userId,
          });
          if (!privilegeAllows(privilege, "edit")) {
            return { ok: false, reason: "task" };
          }

          if (project.organizationId !== task.boardOrganizationId) {
            return { ok: false, reason: "task" };
          }

          const [removed] = await tx
            .delete(projectTicketTable)
            .where(
              and(
                eq(projectTicketTable.projectId, projectId),
                eq(projectTicketTable.taskId, taskId),
              ),
            )
            .returning();
          if (!removed) {
            return { ok: false, reason: "membership" };
          }

          return { ok: true, organizationId: project.organizationId };
        },
      ),
    );

    if (!outcome.ok) {
      if (outcome.reason === "project") {
        return yield* new ProjectNotFoundError({
          message: "Project not found",
        });
      }
      if (outcome.reason === "task") {
        return yield* new ProjectTaskNotFoundError({
          message: "Task not found",
        });
      }
      return yield* new ProjectMembershipNotFoundError({
        message: "Membership not found",
      });
    }
    const { organizationId } = outcome;

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("project.updated", { organizationId, projectId }),
      ),
    );
  },
);

/** Promise boundary (same signature as before the migration). */
export const removeProjectTicket = (input: {
  projectId: string;
  taskId: string;
  userId: string;
}) => Effect.runPromise(removeProjectTicketEffect(input));

export default removeProjectTicket;
