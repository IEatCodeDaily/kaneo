import { Effect } from "effect";
import getTasks from "../../task/controllers/get-tasks";
import { BoardNotFoundError, BoardNotPublicError } from "../errors";

export const getPublicBoardEffect = Effect.fn("board.getPublicBoard")(
  function* (id: string) {
    const result = yield* Effect.promise(() => Promise.resolve(getTasks(id)));

    if (!result.data) {
      return yield* new BoardNotFoundError({ message: "Board not found" });
    }

    if (!result.data.isPublic) {
      return yield* new BoardNotPublicError({
        message: "Board is not public",
      });
    }

    return result.data;
  },
);

/** Promise boundary (same signature as before the migration). */
export async function getPublicBoard(id: string) {
  return Effect.runPromise(getPublicBoardEffect(id));
}

export async function getPublicBoardHandler(params: Record<string, string>) {
  const { id } = params;
  return getPublicBoard(id ?? "");
}
