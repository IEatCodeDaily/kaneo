import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { boardTable } from "../../database/schema";
import { BoardOperationError } from "../errors";
import { getBoardEffect } from "./get-board";

export const deleteBoardEffect = Effect.fn("board.deleteBoard")(function* (
  id: string,
  organizationId: string,
) {
  const database = yield* Database;
  const existingBoard = yield* getBoardEffect(id, organizationId);

  const [deletedBoard] = yield* database.query((db) =>
    db
      .delete(boardTable)
      .where(eq(boardTable.id, id))
      .returning(),
  );

  if (!deletedBoard) {
    return yield* new BoardOperationError({
      message: "Failed to delete board",
    });
  }

  return existingBoard;
});

/** Promise boundary (same signature as before the migration). */
const deleteBoard = (id: string, organizationId: string) =>
  Effect.runPromise(deleteBoardEffect(id, organizationId));

export default deleteBoard;
