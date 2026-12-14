import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import type { DatabaseInstance } from "../../database";
import { boardTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { BoardNotFoundError } from "../errors";

type DbOrTx =
  | DatabaseInstance
  | Parameters<Parameters<DatabaseInstance["transaction"]>[0]>[0];

/**
 * Reserves `count` consecutive task numbers on a board.
 *
 * #127: the board's `lastTaskNumber` is a counter, but `task.number` is also
 * protected by a `(board_id, number)` unique constraint. If any path ever
 * writes a task number without advancing the counter — a restore, an import
 * that failed midway, a direct insert — the counter falls behind the real
 * maximum and the next create hands out a number that already exists. The
 * insert then dies on the unique constraint and the request 500s, permanently,
 * for that board: every retry claims the same colliding number.
 *
 * That is exactly what happened to one board (counter 12, max task number 13).
 * So the claim is written to be self-healing: it advances the counter to at
 * least the board's real maximum before reserving, in a single statement so
 * concurrent claims still serialise on the row lock.
 */
async function claimOn(dbOrTx: DbOrTx, boardId: string, count: number) {
  // GREATEST(counter, COALESCE(max(number), 0)) + count, evaluated atomically
  // against the row being updated, so a drifted counter self-corrects instead
  // of colliding forever.
  const [updated] = await dbOrTx
    .update(boardTable)
    .set({
      lastTaskNumber: sql`GREATEST(
        ${boardTable.lastTaskNumber},
        COALESCE(
          (SELECT MAX(${taskTable.number}) FROM ${taskTable}
            WHERE ${taskTable.boardId} = ${boardTable.id}),
          0
        )
      ) + ${count}`,
    })
    .where(eq(boardTable.id, boardId))
    .returning({ lastTaskNumber: boardTable.lastTaskNumber });

  if (!updated) {
    return null;
  }

  return updated.lastTaskNumber - count + 1;
}

/**
 * Raw face for callers that claim INSIDE their own drizzle transaction.
 * Returns null instead of raising: a typed error thrown through the
 * transaction callback would abort it and surface as a DatabaseError (see
 * update-task-title). Callers check for null after the query resolves.
 */
export function claimTaskNumbersIn(
  dbOrTx: DbOrTx,
  boardId: string,
  count: number,
): Promise<number | null> {
  return claimOn(dbOrTx, boardId, count);
}

export const claimTaskNumbersEffect = Effect.fn("task.claimTaskNumbers")(
  function* (boardId: string, count: number) {
    const database = yield* Database;
    const first = yield* database.query((db) => claimOn(db, boardId, count));
    if (first === null) {
      return yield* new BoardNotFoundError({ message: "Board not found" });
    }
    return first;
  },
);

export const claimTaskNumberEffect = Effect.fn("task.claimTaskNumber")(
  function* (boardId: string) {
    return yield* claimTaskNumbersEffect(boardId, 1);
  },
);

/** Promise boundary (same signature as before the migration). */
const claimTaskNumbers = (boardId: string, count: number) =>
  Effect.runPromise(claimTaskNumbersEffect(boardId, count));

export { claimTaskNumbers };
export default claimTaskNumbers;

/** Promise boundary for the single-number form (same signature as before). */
export const claimTaskNumber = (boardId: string) =>
  Effect.runPromise(claimTaskNumberEffect(boardId));
