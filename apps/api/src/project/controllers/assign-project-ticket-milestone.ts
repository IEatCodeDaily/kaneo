import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  projectMilestoneTable,
  projectTable,
  projectTicketTable,
  taskTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { getResourcePrivilege, privilegeAllows } from "../../resource-access";
import {
  ProjectMembershipNotFoundError,
  ProjectNotFoundError,
  ProjectOperationError,
  ProjectTaskNotFoundError,
} from "../errors";
import { findProjectTicketEffect } from "../project-projection";

/**
 * Assign/reassign/clear a Project Milestone on an already-scoped Project
 * Ticket. This is a mutation of the membership row, not of milestone CRUD or
 * the Task. The same-Project invariant is enforced atomically: the milestone
 * lookup is scoped to `projectId` inside the same transaction as the write, so
 * a cross-Project milestone can never be written. Typed failures ride out of
 * the tx callback as `{ ok: false, reason }` flags, never as throws.
 */
export const assignProjectTicketMilestoneEffect = Effect.fn(
  "project.assignTicketMilestone",
)(function* (
  organizationId: string,
  projectId: string,
  taskId: string,
  projectMilestoneId: string | null,
  userId: string,
) {
  const database = yield* Database;
  const outcome = yield* database.query((db) =>
    db.transaction(
      async (
        tx,
      ): Promise<
        | { ok: true }
        | { ok: false; reason: "project" | "task" | "membership" | "milestone" }
      > => {
        const [project] = await tx
          .select({ organizationId: projectTable.organizationId })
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

        const [membership] = await tx
          .select({ id: projectTicketTable.id })
          .from(projectTicketTable)
          .where(
            and(
              eq(projectTicketTable.projectId, projectId),
              eq(projectTicketTable.taskId, taskId),
            ),
          )
          .for("update")
          .limit(1);
        if (!membership) {
          return { ok: false, reason: "membership" };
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

        await tx
          .update(projectTicketTable)
          .set({ projectMilestoneId })
          .where(eq(projectTicketTable.id, membership.id));

        return { ok: true };
      },
    ),
  );

  if (!outcome.ok) {
    if (outcome.reason === "project" || outcome.reason === "milestone") {
      return yield* new ProjectNotFoundError({ message: "Project not found" });
    }
    if (outcome.reason === "task") {
      return yield* new ProjectTaskNotFoundError({ message: "Task not found" });
    }
    return yield* new ProjectMembershipNotFoundError({
      message: "Membership not found",
    });
  }

  // Post-commit: refresh Project/Milestone/Ticket consumers in this org.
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
});

/** Promise boundary (same signature as before the migration). */
const assignProjectTicketMilestone = (
  organizationId: string,
  projectId: string,
  taskId: string,
  projectMilestoneId: string | null,
  userId: string,
) =>
  Effect.runPromise(
    assignProjectTicketMilestoneEffect(
      organizationId,
      projectId,
      taskId,
      projectMilestoneId,
      userId,
    ),
  );

export default assignProjectTicketMilestone;
