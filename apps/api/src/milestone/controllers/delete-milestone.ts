import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { milestoneTable } from "../../database/schema";
import { Database } from "../../database/service";
import { MilestoneNotFoundError } from "../errors";

export const deleteMilestoneEffect = Effect.fn("milestone.delete")(function* (
  boardId: string,
  id: string,
) {
  const database = yield* Database;

  // Delete only after board ownership is proven by the predicate. The foreign
  // key clears task assignments with ON DELETE SET NULL; pre-clearing them
  // would let a mismatched boardId mutate another board before returning 404.
  const [milestone] = yield* database.query((db) =>
    db
      .delete(milestoneTable)
      .where(
        and(eq(milestoneTable.id, id), eq(milestoneTable.boardId, boardId)),
      )
      .returning(),
  );

  if (!milestone) {
    return yield* new MilestoneNotFoundError({
      message: "Milestone not found",
    });
  }

  return milestone;
});

/** Promise boundary (same signature as before the migration). */
const deleteMilestone = (boardId: string, id: string) =>
  Effect.runPromise(deleteMilestoneEffect(boardId, id));

export default deleteMilestone;
