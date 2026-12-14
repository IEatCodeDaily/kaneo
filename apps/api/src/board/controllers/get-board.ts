import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { boardTable } from "../../database/schema";
import { BoardNotFoundError } from "../errors";

export const getBoardEffect = Effect.fn("board.getBoard")(function* (
  id: string,
  organizationId: string,
) {
  const database = yield* Database;
  const board = yield* database.query((db) =>
    db.query.boardTable.findFirst({
      where: and(
        eq(boardTable.id, id),
        eq(boardTable.organizationId, organizationId),
      ),
      with: {
        tasks: true,
      },
    }),
  );

  if (!board) {
    return yield* new BoardNotFoundError({ message: "Board not found" });
  }

  return board;
});

/** Promise boundary (same signature as before the migration). */
const getBoard = (id: string, organizationId: string) =>
  Effect.runPromise(getBoardEffect(id, organizationId));

export default getBoard;
