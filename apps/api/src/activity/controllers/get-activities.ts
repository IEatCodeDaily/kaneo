import { desc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { activityTable } from "../../database/schema";
import { Database } from "../../database/service";

export const getActivitiesFromTaskIdEffect = Effect.fn("activity.list")(
  function* (taskId: string) {
    const database = yield* Database;
    /*
      Content is returned exactly as stored. A previous upstream fix for
      "Check list won't save" (#640) collapsed every newline run here
      (replace(/\n+/g, "\n")), which silently destroyed blank lines between
      paragraphs on every read — the client never received them, so no amount
      of editor-side normalization could bring them back (KFL-330).
    */
    const activities = yield* database.query((db) =>
      db.query.activityTable.findMany({
        where: eq(activityTable.taskId, taskId),
        orderBy: [desc(activityTable.createdAt)],
      }),
    );

    return activities;
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
const getActivitiesFromTaskId = (taskId: string) =>
  Effect.runPromise(getActivitiesFromTaskIdEffect(taskId));

export default getActivitiesFromTaskId;
