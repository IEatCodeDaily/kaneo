import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable } from "../../database/schema";
import { Database } from "../../database/service";
import { BoardNotFoundError, BoardOperationError } from "../errors";

export const archiveBoardEffect = Effect.fn("board.archiveBoard")(function* (
  id: string,
  organizationId: string,
) {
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

  const [archivedBoard] = yield* database.query((db) =>
    db
      .update(boardTable)
      .set({ archivedAt: new Date() })
      .where(eq(boardTable.id, id))
      .returning(),
  );

  if (!archivedBoard) {
    return yield* new BoardOperationError({
      message: "Failed to archive board",
    });
  }

  return archivedBoard;
});

/** Promise boundary (same signature as before the migration). */
const archiveBoard = (id: string, organizationId: string) =>
  Effect.runPromise(archiveBoardEffect(id, organizationId));

export default archiveBoard;
