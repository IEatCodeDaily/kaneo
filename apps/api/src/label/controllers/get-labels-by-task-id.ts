import { Effect } from "effect";
import { Database } from "../../database/service";

export const getLabelsByTaskIdEffect = Effect.fn("label.getLabelsByTaskId")(
  function* (taskId: string) {
    const database = yield* Database;
    return yield* database.query((db) =>
      db.query.labelTable.findMany({
        where: (label, { eq: eqCol }) => eqCol(label.taskId, taskId),
      }),
    );
  },
);

/** Promise boundary (same signature as before the migration). */
const getLabelsByTaskId = (taskId: string) =>
  Effect.runPromise(getLabelsByTaskIdEffect(taskId));

export default getLabelsByTaskId;
