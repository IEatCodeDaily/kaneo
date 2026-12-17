import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable, flagTypeTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  BoardNotFoundError,
  FlagConflictError,
  FlagOperationError,
} from "../errors";

export const createFlagTypeEffect = Effect.fn("flag.createType")(function* ({
  boardId,
  name,
  color,
  icon,
  position,
}: {
  boardId: string;
  name: string;
  color?: string | null;
  icon?: string | null;
  position?: number;
}) {
  const database = yield* Database;
  const [board] = yield* database.query((db) =>
    db
      .select({ id: boardTable.id })
      .from(boardTable)
      .where(eq(boardTable.id, boardId))
      .limit(1),
  );

  if (!board) {
    return yield* new BoardNotFoundError({ message: "Board not found" });
  }

  const [duplicate] = yield* database.query((db) =>
    db
      .select({ id: flagTypeTable.id })
      .from(flagTypeTable)
      .where(
        and(eq(flagTypeTable.boardId, boardId), eq(flagTypeTable.name, name)),
      )
      .limit(1),
  );

  if (duplicate) {
    return yield* new FlagConflictError({
      message: "A flag type with this name already exists on this board",
    });
  }

  const [flagType] = yield* database.query((db) =>
    db
      .insert(flagTypeTable)
      .values({
        boardId,
        name,
        color: color ?? null,
        icon: icon ?? null,
        position: position ?? 0,
      })
      .returning(),
  );

  if (!flagType) {
    return yield* new FlagOperationError({
      message: "Failed to create flag type",
    });
  }

  return flagType;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const createFlagType = (input: {
  boardId: string;
  name: string;
  color?: string | null;
  icon?: string | null;
  position?: number;
}) => Effect.runPromise(createFlagTypeEffect(input));

export default createFlagType;
