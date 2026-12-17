import { and, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { flagTypeTable, taskFlagTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { FlagConflictError, TaskFlagNotFoundError } from "../errors";

/**
 * Unflag a task. This is an UPDATE, never a DELETE: the row is kept as the
 * audit trail and we stamp who resolved it (resolvedBy) and when (resolvedAt).
 * Only currently-active flags (resolvedAt IS NULL) can be resolved, so a
 * second unflag can't overwrite the original resolver.
 */
export const resolveTaskFlagEffect = Effect.fn("flag.resolve")(function* (
  id: string,
  resolvedBy: string,
  resolveNote: string,
) {
  const database = yield* Database;
  const [flag] = yield* database.query((db) =>
    db.select().from(taskFlagTable).where(eq(taskFlagTable.id, id)).limit(1),
  );

  if (!flag) {
    return yield* new TaskFlagNotFoundError({ message: "Flag not found" });
  }

  if (flag.resolvedAt) {
    return yield* new FlagConflictError({
      message: "Flag is already resolved",
    });
  }

  const [resolved] = yield* database.query((db) =>
    db
      .update(taskFlagTable)
      .set({
        resolvedAt: new Date(),
        resolvedBy,
        resolveNote,
        updatedAt: new Date(),
      })
      .where(and(eq(taskFlagTable.id, id), isNull(taskFlagTable.resolvedAt)))
      .returning(),
  );

  if (!resolved) {
    return yield* new FlagConflictError({
      message: "Flag is already resolved",
    });
  }

  const [task] = yield* database.query((db) =>
    db
      .select({ id: taskTable.id, boardId: taskTable.boardId })
      .from(taskTable)
      .where(eq(taskTable.id, resolved.taskId))
      .limit(1),
  );

  // #107: the activity feed renders flag entries with the flag type's own
  // colour and icon. flag_resolved used to publish only the id, so a resolved
  // entry rendered as a colourless generic row next to its own flag_raised.
  const [flagType] = yield* database.query((db) =>
    db
      .select({
        name: flagTypeTable.name,
        color: flagTypeTable.color,
        icon: flagTypeTable.icon,
      })
      .from(flagTypeTable)
      .where(eq(flagTypeTable.id, resolved.flagTypeId))
      .limit(1),
  );

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task.flag_resolved", {
        boardId: task?.boardId,
        taskId: resolved.taskId,
        userId: resolvedBy,
        type: "flag_resolved",
        flagId: resolved.id,
        flagTypeId: resolved.flagTypeId,
        flagTypeName: flagType?.name,
        flagTypeColor: flagType?.color ?? null,
        flagTypeIcon: flagType?.icon ?? null,
        resolvedBy,
        resolveNote,
        targetUserId: resolved.targetUserId,
        targetTeamId: resolved.targetTeamId,
      }),
    ),
  );

  return resolved;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const resolveTaskFlag = (id: string, resolvedBy: string, resolveNote: string) =>
  Effect.runPromise(resolveTaskFlagEffect(id, resolvedBy, resolveNote));

export default resolveTaskFlag;
