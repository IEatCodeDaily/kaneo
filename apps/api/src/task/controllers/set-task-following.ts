import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskFollowerTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { TaskNotFoundError } from "../errors";

/**
 * KFL-339: follow / unfollow a ticket.
 *
 * Following is ORTHOGONAL to assignment and activity: it records an explicit,
 * durable interest so a user keeps receiving notifications for a ticket they
 * never commented on and are not assigned to. Unfollowing only removes the
 * explicit row — it can never strip someone from the assignee/participant
 * recipient sets, which are derived elsewhere.
 *
 * Idempotent on both sides: following twice is a no-op thanks to the
 * UNIQUE(task_id, user_id) constraint, and unfollowing when not following
 * succeeds silently. A double-clicked button must not 500.
 */
export const setTaskFollowingEffect = Effect.fn("task.setTaskFollowing")(
  function* ({
    taskId,
    userId,
    following,
  }: {
    taskId: string;
    userId: string;
    following: boolean;
  }) {
    const database = yield* Database;
    const [task] = yield* database.query((db) =>
      db
        .select({ id: taskTable.id })
        .from(taskTable)
        .where(eq(taskTable.id, taskId))
        .limit(1),
    );

    if (!task) {
      return yield* new TaskNotFoundError({ message: "Task not found" });
    }

    if (following) {
      yield* database.query((db) =>
        db
          .insert(taskFollowerTable)
          .values({ taskId, userId })
          .onConflictDoNothing({
            target: [taskFollowerTable.taskId, taskFollowerTable.userId],
          }),
      );
    } else {
      yield* database.query((db) =>
        db
          .delete(taskFollowerTable)
          .where(
            and(
              eq(taskFollowerTable.taskId, taskId),
              eq(taskFollowerTable.userId, userId),
            ),
          ),
      );
    }

    return { taskId, following };
  },
);

export const isFollowingTaskEffect = Effect.fn("task.isFollowingTask")(
  function* ({ taskId, userId }: { taskId: string; userId: string }) {
    const database = yield* Database;
    const [row] = yield* database.query((db) =>
      db
        .select({ id: taskFollowerTable.id })
        .from(taskFollowerTable)
        .where(
          and(
            eq(taskFollowerTable.taskId, taskId),
            eq(taskFollowerTable.userId, userId),
          ),
        )
        .limit(1),
    );

    return Boolean(row);
  },
);

/** Promise boundary (same signature as before the migration). */
const setTaskFollowing = (input: {
  taskId: string;
  userId: string;
  following: boolean;
}) => Effect.runPromise(setTaskFollowingEffect(input));

export async function isFollowingTask(input: {
  taskId: string;
  userId: string;
}) {
  return Effect.runPromise(isFollowingTaskEffect(input));
}

export default setTaskFollowing;
