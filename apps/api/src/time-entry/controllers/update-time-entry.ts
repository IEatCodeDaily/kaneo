import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { timeEntryTable } from "../../database/schema";
import { Database } from "../../database/service";
import { TimeEntryNotFoundError, TimeEntryValidationError } from "../errors";

type UpdateTimeEntryParams = {
  timeEntryId: string;
  startTime: Date;
  endTime?: Date;
  description?: string;
};

export const updateTimeEntryEffect = Effect.fn("timeEntry.update")(function* (
  params: UpdateTimeEntryParams,
) {
  const database = yield* Database;
  const { timeEntryId, startTime, endTime, description } = params;

  const [existingTimeEntry] = yield* database.query((db) =>
    db.select().from(timeEntryTable).where(eq(timeEntryTable.id, timeEntryId)),
  );

  if (!existingTimeEntry) {
    return yield* new TimeEntryNotFoundError({
      message: "Time entry not found",
    });
  }

  const effectiveEndTime = endTime ?? existingTimeEntry.endTime;

  if (effectiveEndTime && startTime.getTime() > effectiveEndTime.getTime()) {
    return yield* new TimeEntryValidationError({
      message:
        "Start time cannot be after end time. Please adjust the time range.",
    });
  }

  let duration: number | null = null;
  if (effectiveEndTime) {
    duration = Math.floor(
      (effectiveEndTime.getTime() - startTime.getTime()) / 1000,
    ); // duration in seconds
  }

  const [updatedTimeEntry] = yield* database.query((db) =>
    db
      .update(timeEntryTable)
      .set({
        startTime,
        endTime: effectiveEndTime,
        duration,
        ...(description !== undefined && { description }),
      })
      .where(eq(timeEntryTable.id, timeEntryId))
      .returning(),
  );

  return updatedTimeEntry;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const updateTimeEntry = (params: UpdateTimeEntryParams) =>
  Effect.runPromise(updateTimeEntryEffect(params));

export default updateTimeEntry;
