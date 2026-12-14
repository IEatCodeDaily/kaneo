import { Effect } from "effect";
import { taskFollowerTable } from "../../database/schema";
import { Database } from "../../database/service";

/**
 * Persist one or more automatic follow relationships.
 *
 * This deliberately does not validate that the task exists: every caller runs
 * after the task has been loaded or created, and task_follower's foreign key is
 * the final integrity boundary. Keeping this as a single insert also makes a
 * multi-mention trigger one query rather than N task lookups + N inserts.
 */
export const ensureTaskFollowersEffect = Effect.fn("task.ensureTaskFollowers")(
  function* ({
    taskId,
    userIds,
  }: {
    taskId: string;
    userIds: Array<string | null | undefined>;
  }) {
    const uniqueUserIds = Array.from(
      new Set(userIds.filter((id): id is string => Boolean(id))),
    );
    if (uniqueUserIds.length === 0) return;

    const database = yield* Database;
    yield* database.query((db) =>
      db
        .insert(taskFollowerTable)
        .values(uniqueUserIds.map((userId) => ({ taskId, userId })))
        .onConflictDoNothing({
          target: [taskFollowerTable.taskId, taskFollowerTable.userId],
        }),
    );
  },
);

/** Promise boundary (same signature as before the migration). */
const ensureTaskFollowers = (input: {
  taskId: string;
  userIds: Array<string | null | undefined>;
}) => Effect.runPromise(ensureTaskFollowersEffect(input));

export default ensureTaskFollowers;
