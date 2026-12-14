import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  organizationMemberTable,
  taskTable,
  teamTable,
  userTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import {
  TaskNotFoundError,
  TaskOperationError,
  TaskValidationError,
} from "../errors";
import { ensureTaskFollowersEffect } from "./ensure-task-followers";

export const updateTaskAssigneeEffect = Effect.fn("task.updateTaskAssignee")(
  function* ({
    id,
    userId,
    teamId,
    currentUserId,
    organizationId,
  }: {
    id: string;
    userId: string | null;
    teamId: string | null;
    currentUserId: string;
    organizationId: string;
  }) {
    if (userId && teamId) {
      return yield* new TaskValidationError({
        message: "A task can only be assigned to one user or team",
      });
    }

    const database = yield* Database;
    const existingTask = yield* database.query((db) =>
      db.query.taskTable.findFirst({
        where: eq(taskTable.id, id),
      }),
    );
    if (!existingTask) {
      return yield* new TaskNotFoundError({ message: "Task not found" });
    }

    let newAssigneeName: string | undefined;
    if (userId) {
      const [member] = yield* database.query((db) =>
        db
          .select({ name: userTable.name })
          .from(organizationMemberTable)
          .innerJoin(
            userTable,
            eq(organizationMemberTable.userId, userTable.id),
          )
          .where(
            and(
              eq(organizationMemberTable.organizationId, organizationId),
              eq(organizationMemberTable.userId, userId),
            ),
          )
          .limit(1),
      );
      if (!member) {
        return yield* new TaskValidationError({
          message: "User does not belong to the organization",
        });
      }
      newAssigneeName = member.name;
    }
    if (teamId) {
      const [team] = yield* database.query((db) =>
        db
          .select({ name: teamTable.name })
          .from(teamTable)
          .where(
            and(
              eq(teamTable.organizationId, organizationId),
              eq(teamTable.id, teamId),
            ),
          )
          .limit(1),
      );
      if (!team) {
        return yield* new TaskValidationError({
          message: "Team does not belong to the organization",
        });
      }
      newAssigneeName = team.name;
    }

    if (existingTask.userId === userId && existingTask.teamId === teamId) {
      return existingTask;
    }

    const [updatedTask] = yield* database.query((db) =>
      db
        .update(taskTable)
        .set({ userId, teamId })
        .where(eq(taskTable.id, id))
        .returning(),
    );
    if (!updatedTask) {
      return yield* new TaskOperationError({
        message: "Failed to update task assignee",
      });
    }

    if (userId) {
      yield* ensureTaskFollowersEffect({
        taskId: updatedTask.id,
        userIds: [userId],
      });
    }

    if (!userId && !teamId) {
      yield* Effect.promise(() =>
        Promise.resolve(
          publishEvent("task.unassigned", {
            taskId: updatedTask.id,
            boardId: updatedTask.boardId,
            userId: currentUserId,
            title: updatedTask.title,
            type: "unassigned",
          }),
        ),
      );
      return updatedTask;
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.assignee_changed", {
          taskId: updatedTask.id,
          boardId: updatedTask.boardId,
          userId: currentUserId,
          oldAssignee: existingTask.userId ?? existingTask.teamId,
          newAssignee: newAssigneeName,
          newAssigneeId: userId ?? teamId,
          title: updatedTask.title,
          type: "assignee_changed",
        }),
      ),
    );
    return updatedTask;
  },
);

/** Promise boundary (same signature as before the migration). */
const updateTaskAssignee = (input: {
  id: string;
  userId: string | null;
  teamId: string | null;
  currentUserId: string;
  organizationId: string;
}) => Effect.runPromise(updateTaskAssigneeEffect(input));

export default updateTaskAssignee;
