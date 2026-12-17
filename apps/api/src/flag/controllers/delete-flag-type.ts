import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { flagTypeTable } from "../../database/schema";
import { Database } from "../../database/service";
import { FlagTypeNotFoundError } from "../errors";

export const deleteFlagTypeEffect = Effect.fn("flag.deleteType")(function* (
  id: string,
) {
  const database = yield* Database;
  const [deleted] = yield* database.query((db) =>
    db.delete(flagTypeTable).where(eq(flagTypeTable.id, id)).returning(),
  );

  if (!deleted) {
    return yield* new FlagTypeNotFoundError({
      message: "Flag type not found",
    });
  }

  return deleted;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const deleteFlagType = (id: string) =>
  Effect.runPromise(deleteFlagTypeEffect(id));

export default deleteFlagType;
