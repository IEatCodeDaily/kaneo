import { asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { milestoneTable } from "../../database/schema";
import { Database } from "../../database/service";

/**
 * Milestones are BOARD-SCOPED. The boardId filter below is the scoping
 * guarantee: a caller must never see milestones belonging to another board.
 */
export const getMilestonesByBoardIdEffect = Effect.fn("milestone.list")(
  function* (boardId: string) {
    const database = yield* Database;

    const milestones = yield* database.query((db) =>
      db
        .select()
        .from(milestoneTable)
        .where(eq(milestoneTable.boardId, boardId))
        .orderBy(asc(milestoneTable.position), asc(milestoneTable.createdAt)),
    );

    return milestones;
  },
);

/** Promise boundary (same signature as before the migration). */
const getMilestonesByBoardId = (boardId: string) =>
  Effect.runPromise(getMilestonesByBoardIdEffect(boardId));

export default getMilestonesByBoardId;
