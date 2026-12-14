import { and, eq, inArray, sql } from "drizzle-orm";
import { Effect } from "effect";
import { columnTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { TaskValidationError } from "../errors";

type TaskOrderUpdate = {
  id: string;
  position: number;
  status: string;
};

export function taskStatusColumnIds(
  columns: { id: string; slug: string }[],
): Map<string, string | null> {
  const statuses = new Map<string, string | null>();
  for (const column of columns) {
    statuses.set(column.id, column.id);
    statuses.set(column.slug, column.id);
  }
  return statuses;
}

export const reorderTasksEffect = Effect.fn("task.reorderTasks")(
  function* (boardId: string, updates: TaskOrderUpdate[], userId: string) {
    const ids = updates.map((update) => update.id);
    if (new Set(ids).size !== ids.length) {
      return yield* new TaskValidationError({
        message: "Duplicate task IDs",
      });
    }

    const database = yield* Database;
    const [tasks, columns] = yield* Effect.all([
      database.query((db) =>
        db
          .select({ id: taskTable.id })
          .from(taskTable)
          .where(and(eq(taskTable.boardId, boardId), inArray(taskTable.id, ids))),
      ),
      database.query((db) =>
        db
          .select({ id: columnTable.id, slug: columnTable.slug })
          .from(columnTable)
          .where(eq(columnTable.boardId, boardId)),
      ),
    ]);
    if (tasks.length !== updates.length) {
      return yield* new TaskValidationError({
        message: "Every task must belong to the target board",
      });
    }

    const columnIds = taskStatusColumnIds(columns);
    if (updates.some((update) => !columnIds.has(update.status))) {
      return yield* new TaskValidationError({ message: "Invalid task status" });
    }

    const values = updates.map(
      (update) =>
        sql`(${update.id}::text, ${columnIds.get(update.status)}::text, ${update.position}::integer, ${update.status}::text)`,
    );
    yield* database.query((db) =>
      db.execute(sql`
        UPDATE ${taskTable} AS task
        SET
          column_id = incoming.column_id,
          position = incoming.position,
          status = incoming.status,
          updated_at = NOW()
        FROM (VALUES ${sql.join(values, sql`, `)})
          AS incoming(id, column_id, position, status)
        WHERE task.id = incoming.id
          AND task.board_id = ${boardId}
      `),
    );

    yield* Effect.promise(() =>
      Promise.resolve(publishEvent("task-relation.refresh", { boardId, userId })),
    );
    return { success: true, updatedCount: updates.length };
  },
);

/** Promise boundary (same signature as before the migration). */
const reorderTasks = (boardId: string, updates: TaskOrderUpdate[], userId: string) =>
  Effect.runPromise(reorderTasksEffect(boardId, updates, userId));

export default reorderTasks;
