import { and, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  flagTypeTable,
  taskFlagTable,
  taskTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { TaskNotFoundError } from "../../task/errors";
import {
  FlagConflictError,
  FlagOperationError,
  FlagTypeBoardMismatchError,
  FlagValidationError,
} from "../errors";

/**
 * Raise a flag on a task. Flags are entirely separate from task.status — this
 * never touches the task row. A flag is raised BY `flaggedBy` and aimed AT
 * exactly one of a user or a team.
 */
export const raiseTaskFlagEffect = Effect.fn("flag.raise")(function* ({
  taskId,
  flagTypeId,
  flaggedBy,
  targetUserId,
  targetTeamId,
  note,
}: {
  taskId: string;
  flagTypeId: string;
  flaggedBy: string;
  targetUserId?: string | null;
  targetTeamId?: string | null;
  note?: string | null;
}) {
  const database = yield* Database;
  if (Boolean(targetUserId) === Boolean(targetTeamId)) {
    return yield* new FlagValidationError({
      message: "A flag must target exactly one of targetUserId or targetTeamId",
    });
  }

  const [task] = yield* database.query((db) =>
    db
      .select({
        id: taskTable.id,
        boardId: taskTable.boardId,
        organizationId: boardTable.organizationId,
      })
      .from(taskTable)
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      .where(eq(taskTable.id, taskId))
      .limit(1),
  );

  if (!task) {
    return yield* new TaskNotFoundError({ message: "Task not found" });
  }

  const [flagType] = yield* database.query((db) =>
    db
      .select({
        id: flagTypeTable.id,
        name: flagTypeTable.name,
        color: flagTypeTable.color,
        icon: flagTypeTable.icon,
      })
      .from(flagTypeTable)
      .where(
        and(
          eq(flagTypeTable.id, flagTypeId),
          eq(flagTypeTable.boardId, task.boardId),
        ),
      )
      .limit(1),
  );

  if (!flagType) {
    return yield* new FlagTypeBoardMismatchError({
      message: "Flag type not found on this board",
    });
  }

  // Don't stack duplicate active flags of the same type at the same target.
  const [existing] = yield* database.query((db) =>
    db
      .select({ id: taskFlagTable.id })
      .from(taskFlagTable)
      .where(
        and(
          eq(taskFlagTable.taskId, taskId),
          eq(taskFlagTable.flagTypeId, flagTypeId),
          isNull(taskFlagTable.resolvedAt),
          targetUserId
            ? eq(taskFlagTable.targetUserId, targetUserId)
            : eq(taskFlagTable.targetTeamId, targetTeamId as string),
        ),
      )
      .limit(1),
  );

  if (existing) {
    return yield* new FlagConflictError({
      message: "This flag is already active for that target",
    });
  }

  const [flag] = yield* database.query((db) =>
    db
      .insert(taskFlagTable)
      .values({
        taskId,
        flagTypeId,
        flaggedBy,
        targetUserId: targetUserId ?? null,
        targetTeamId: targetTeamId ?? null,
        note: note ?? null,
      })
      .returning(),
  );

  if (!flag) {
    return yield* new FlagOperationError({
      message: "Failed to raise flag",
    });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task.flag_raised", {
        boardId: task.boardId,
        taskId: task.id,
        userId: flaggedBy,
        type: "flag_raised",
        flagId: flag.id,
        flagTypeId,
        flagTypeName: flagType.name,
        flagTypeColor: flagType.color ?? null,
        flagTypeIcon: flagType.icon ?? null,
        targetUserId: flag.targetUserId,
        targetTeamId: flag.targetTeamId,
        note: flag.note,
      }),
    ),
  );

  return flag;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const raiseTaskFlag = (input: {
  taskId: string;
  flagTypeId: string;
  flaggedBy: string;
  targetUserId?: string | null;
  targetTeamId?: string | null;
  note?: string | null;
}) => Effect.runPromise(raiseTaskFlagEffect(input));

export default raiseTaskFlag;
