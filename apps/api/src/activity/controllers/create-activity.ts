import { Effect } from "effect";
import { activityTable } from "../../database/schema";
import { Database } from "../../database/service";

export const createActivityEffect = Effect.fn("activity.create")(function* (
  taskId: string,
  type: string,
  userId: string,
  content: string | null,
  eventData?: Record<string, unknown> | null,
) {
  const database = yield* Database;
  const [activity] = yield* database.query((db) =>
    db
      .insert(activityTable)
      .values({
        taskId,
        type,
        userId,
        content,
        eventData: eventData ?? null,
      })
      .returning(),
  );
  return activity;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const createActivity = (
  taskId: string,
  type: string,
  userId: string,
  content: string | null,
  eventData?: Record<string, unknown> | null,
) =>
  Effect.runPromise(
    createActivityEffect(taskId, type, userId, content, eventData),
  );

export default createActivity;
