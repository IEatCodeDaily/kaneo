import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { timeEntryTable } from "../../database/schema";
import { Database } from "../../database/service";

export const getTimeEntryEffect = Effect.fn("timeEntry.get")(function* (
  id: string,
) {
  const database = yield* Database;
  const [timeEntry] = yield* database.query((db) =>
    db.select().from(timeEntryTable).where(eq(timeEntryTable.id, id)),
  );

  return timeEntry;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const getTimeEntry = (id: string) => Effect.runPromise(getTimeEntryEffect(id));

export default getTimeEntry;
