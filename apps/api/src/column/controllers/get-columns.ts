import { asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { columnTable } from "../../database/schema";
import { compareStatuses } from "../../task/status-taxonomy";

/** A board's statuses in display order: type rank, then position in type. */
export const getColumnsEffect = Effect.fn("column.getColumns")(function* (
  boardId: string,
) {
  const database = yield* Database;
  const columns = yield* database.query((db) =>
    db
      .select()
      .from(columnTable)
      .where(eq(columnTable.boardId, boardId))
      .orderBy(asc(columnTable.position)),
  );

  return columns.sort(compareStatuses);
});

/** Promise boundary (same signature as before the migration). */
const getColumns = (boardId: string) =>
  Effect.runPromise(getColumnsEffect(boardId));

export default getColumns;
