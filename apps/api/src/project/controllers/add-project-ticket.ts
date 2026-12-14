import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import {
  boardTable,
  projectMilestoneTable,
  projectTable,
  projectTicketTable,
  taskTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { getResourcePrivilege, privilegeAllows } from "../../resource-access";
import {
  ProjectConflictError,
  ProjectNotFoundError,
  ProjectOperationError,
  ProjectTaskNotFoundError,
} from "../errors";
import { findProjectTicketEffect } from "../project-projection";

/**
 * Scope a ticket into a Project. The same-organization proof and the
 * zero-or-one Project membership check both run inside the insert
 * transaction, so a foreign-org or already-scoped ticket can never leave a
 * partial association behind. Typed failures ride out of the tx callback as
 * `{ ok: false, reason }` flags, so they never throw through the callback.
 */
export const addProjectTicketEffect = Effect.fn("project.addTicket")(
  function* ({
    projectId,
    taskId,
    rank,
    projectMilestoneId,
    userId,
  }: {
    projectId: string;
    taskId: string;
    rank: number | undefined;
    projectMilestoneId: string | null | undefined;
    userId: string;
  }) {
    const database = yield* Database;
    const outcome = yield* database.query((db) =>
      db.transaction(
        async (
          tx,
        ): Promise<
          | { ok: true; organizationId: string }
          | {
              ok: false;
              reason:
                | "project"
                | "task"
                | "conflict"
                | "milestone"
                | "insert";
            }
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

          // fromTask-equivalent Board `edit` access, resolved against the board's
          // own organization. Denials 404 (never 403) so the caller cannot probe
          // which tasks/boards exist.
          const privilege = await getResourcePrivilege({
            organizationId: task.boardOrganizationId,
            resourceType: "board",
            resourceId: task.boardId,
            userId,
          });
          if (!privilegeAllows(privilege, "edit")) {
            return { ok: false, reason: "task" };
          }

          // The database cannot prove same-organization; the task reaches its org
          // through its board, so the proof is explicit here.
          if (project.organizationId !== task.boardOrganizationId) {
            return { ok: false, reason: "task" };
          }

          const [existing] = await tx
            .select({ id: projectTicketTable.id })
            .from(projectTicketTable)
            .where(eq(projectTicketTable.taskId, taskId))
            .limit(1);
          if (existing) {
            return { ok: false, reason: "conflict" };
          }
          if (projectMilestoneId) {
            const [milestone] = await tx
              .select({ id: projectMilestoneTable.id })
              .from(projectMilestoneTable)
              .where(
                and(
                  eq(projectMilestoneTable.id, projectMilestoneId),
                  eq(projectMilestoneTable.projectId, projectId),
                ),
              )
              .limit(1);
            if (!milestone) {
              return { ok: false, reason: "milestone" };
            }
          }

          const [inserted] = await tx
            .insert(projectTicketTable)
            .values({
              projectId,
              taskId,
              rank: rank ?? 0,
              addedBy: userId,
              projectMilestoneId: projectMilestoneId ?? null,
            })
            .returning();
          if (!inserted) {
            return { ok: false, reason: "insert" };
          }

          return { ok: true, organizationId: project.organizationId };
        },
      ),
    );

    if (!outcome.ok) {
      if (outcome.reason === "project" || outcome.reason === "milestone") {
        return yield* new ProjectNotFoundError({
          message: "Project not found",
        });
      }
      if (outcome.reason === "task") {
        return yield* new ProjectTaskNotFoundError({
          message: "Task not found",
        });
      }
      if (outcome.reason === "conflict") {
        return yield* new ProjectConflictError({
          message: "Ticket is already scoped to a Project",
        });
      }
      return yield* new ProjectOperationError({
        message: "Failed to scope ticket",
      });
    }
    const { organizationId } = outcome;

    // Post-commit: refresh every Project consumer in this organization.
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("project.updated", { organizationId, projectId }),
      ),
    );

    const ticket = yield* findProjectTicketEffect(
      organizationId,
      projectId,
      taskId,
      userId,
    );
    if (!ticket) {
      return yield* new ProjectOperationError({
        message: "Failed to load scoped ticket",
      });
    }
    return ticket;
  },
);

/** Promise boundary (same signature as before the migration). */
export const addProjectTicket = (input: {
  projectId: string;
  taskId: string;
  rank: number | undefined;
  projectMilestoneId: string | null | undefined;
  userId: string;
}) => Effect.runPromise(addProjectTicketEffect(input));

export default addProjectTicket;
