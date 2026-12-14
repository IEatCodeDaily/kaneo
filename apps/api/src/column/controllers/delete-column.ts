import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { columnTable, taskTable } from "../../database/schema";
import {
  StatusConflictError,
  StatusNotFoundError,
} from "../errors";
import { assertNotLastOfTypeEffect } from "./update-column";

export const deleteColumnEffect = Effect.fn("column.deleteColumn")(function* (
  id: string,
) {
  const database = yield* Database;

  const existing = yield* database.query((db) =>
    db.query.columnTable.findFirst({
      where: eq(columnTable.id, id),
    }),
  );

  if (!existing) {
    return yield* new StatusNotFoundError({ message: "Status not found" });
  }

  yield* assertNotLastOfTypeEffect(existing);

  const [taskCount] = yield* database.query((db) =>
    db
      .select({ count: sql<number>`count(*)` })
      .from(taskTable)
      .where(eq(taskTable.columnId, id)),
  );

  if (taskCount && taskCount.count > 0) {
    return yield* new StatusConflictError({
      message:
        "Cannot delete a status that has tickets. Move or delete them first.",
    });
  }

  yield* database.query((db) =>
    db.delete(columnTable).where(eq(columnTable.id, id)),
  );

  return existing;
});

/** Promise boundary (same signature as before the migration). */
const deleteColumn = (id: string) => Effect.runPromise(deleteColumnEffect(id));

export default deleteColumn;
