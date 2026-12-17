import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { flagTypeTable } from "../../database/schema";
import { Database } from "../../database/service";
import { FlagTypeNotFoundError } from "../errors";

export const updateFlagTypeEffect = Effect.fn("flag.updateType")(function* (
  id: string,
  values: {
    name?: string;
    color?: string | null;
    icon?: string | null;
    position?: number;
  },
) {
  const database = yield* Database;
  const [updated] = yield* database.query((db) =>
    db
      .update(flagTypeTable)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(flagTypeTable.id, id))
      .returning(),
  );

  if (!updated) {
    return yield* new FlagTypeNotFoundError({
      message: "Flag type not found",
    });
  }

  return updated;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const updateFlagType = (
  id: string,
  values: {
    name?: string;
    color?: string | null;
    icon?: string | null;
    position?: number;
  },
) => Effect.runPromise(updateFlagTypeEffect(id, values));

export default updateFlagType;
