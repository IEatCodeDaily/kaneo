import { and, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { columnTable } from "../../database/schema";
import { StatusValidationError } from "../errors";
import { getColumnsEffect } from "./get-columns";

/**
 * Positions are per type (order WITHIN a type group). A reorder may only
 * shuffle statuses of one type — changing type is an explicit update, never a
 * side effect of a drag.
 */
export const reorderColumnsEffect = Effect.fn("column.reorderColumns")(
  function* (
    boardId: string,
    columns: Array<{ id: string; position: number }>,
  ) {
    if (columns.length === 0) return yield* getColumnsEffect(boardId);

    const database = yield* Database;

    const rows = yield* database.query((db) =>
      db
        .select({ id: columnTable.id, statusType: columnTable.statusType })
        .from(columnTable)
        .where(
          and(
            eq(columnTable.boardId, boardId),
            inArray(
              columnTable.id,
              columns.map((col) => col.id),
            ),
          ),
        ),
    );

    if (rows.length !== columns.length) {
      return yield* new StatusValidationError({
        message: "Every status must belong to this board",
      });
    }
    if (new Set(rows.map((row) => row.statusType)).size > 1) {
      return yield* new StatusValidationError({
        message: "Statuses can only be reordered within one type",
      });
    }

    for (const col of columns) {
      yield* database.query((db) =>
        db
          .update(columnTable)
          .set({ position: col.position })
          .where(
            and(eq(columnTable.id, col.id), eq(columnTable.boardId, boardId)),
          ),
      );
    }

    return yield* getColumnsEffect(boardId);
  },
);

/** Promise boundary (same signature as before the migration). */
const reorderColumns = (
  boardId: string,
  columns: Array<{ id: string; position: number }>,
) => Effect.runPromise(reorderColumnsEffect(boardId, columns));

export default reorderColumns;
