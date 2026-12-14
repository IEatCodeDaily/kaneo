import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable } from "../../database/schema";
import { Database } from "../../database/service";
import { BoardNotFoundError, BoardOperationError } from "../errors";

export const unarchiveBoardEffect = Effect.fn("board.unarchiveBoard")(
  function* (id: string, organizationId: string) {
    const database = yield* Database;

    const [existingBoard] = yield* database.query((db) =>
      db
        .select()
        .from(boardTable)
        .where(
          and(
            eq(boardTable.id, id),
            eq(boardTable.organizationId, organizationId),
          ),
        ),
    );

    if (!existingBoard) {
      return yield* new BoardNotFoundError({
        message:
          "Board doesn't exist or doesn't belong to the specified organization",
      });
    }

    const [unarchivedBoard] = yield* database.query((db) =>
      db
        .update(boardTable)
        .set({ archivedAt: null })
        .where(eq(boardTable.id, id))
        .returning(),
    );

    if (!unarchivedBoard) {
      return yield* new BoardOperationError({
        message: "Failed to unarchive board",
      });
    }

    return unarchivedBoard;
  },
);

/** Promise boundary (same signature as before the migration). */
const unarchiveBoard = (id: string, organizationId: string) =>
  Effect.runPromise(unarchiveBoardEffect(id, organizationId));

export default unarchiveBoard;
