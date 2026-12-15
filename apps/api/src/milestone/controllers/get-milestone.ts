import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { milestoneTable } from "../../database/schema";
import { Database } from "../../database/service";
import { MilestoneNotFoundError } from "../errors";

export const getMilestoneEffect = Effect.fn("milestone.get")(function* (
  boardId: string,
  id: string,
) {
  const database = yield* Database;

  const [milestone] = yield* database.query((db) =>
    db
      .select()
      .from(milestoneTable)
      .where(
        and(eq(milestoneTable.id, id), eq(milestoneTable.boardId, boardId)),
      )
      .limit(1),
  );

  if (!milestone) {
    return yield* new MilestoneNotFoundError({
      message: "Milestone not found",
    });
  }

  return milestone;
});

/** Promise boundary (same signature as before the migration). */
const getMilestone = (boardId: string, id: string) =>
  Effect.runPromise(getMilestoneEffect(boardId, id));

export default getMilestone;
