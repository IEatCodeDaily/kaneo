import { and, eq, or } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  taskRelationTable,
  taskTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { TaskNotFoundError } from "../../task/errors";
import {
  TaskRelationConflictError,
  TaskRelationOperationError,
  TaskRelationValidationError,
} from "../errors";
import {
  clampSubtaskDepthLimit,
  exceedsSubtaskDepthLimit,
  subtaskDepthLimitMessage,
} from "./subtask-depth";

export const createTaskRelationEffect = Effect.fn(
  "task-relation.createTaskRelation",
)(function* ({
  sourceTaskId,
  targetTaskId,
  relationType,
  userId,
  organizationId,
}: {
  sourceTaskId: string;
  targetTaskId: string;
  relationType: string;
  userId: string;
  organizationId: string;
}) {
  if (sourceTaskId === targetTaskId) {
    return yield* new TaskRelationValidationError({
      message: "Cannot create a relation between a task and itself",
    });
  }

  const database = yield* Database;

  const [sourceTask] = yield* database.query((db) =>
    db
      .select({
        id: taskTable.id,
        boardId: taskTable.boardId,
        organizationId: boardTable.organizationId,
      })
      .from(taskTable)
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      .where(
        and(
          eq(taskTable.id, sourceTaskId),
          eq(boardTable.organizationId, organizationId),
        ),
      )
      .limit(1),
  );

  if (!sourceTask) {
    return yield* new TaskNotFoundError({ message: "Source task not found" });
  }

  const [targetTask] = yield* database.query((db) =>
    db
      .select({
        id: taskTable.id,
        boardId: taskTable.boardId,
        organizationId: boardTable.organizationId,
      })
      .from(taskTable)
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      .where(
        and(
          eq(taskTable.id, targetTaskId),
          eq(boardTable.organizationId, organizationId),
        ),
      )
      .limit(1),
  );

  if (!targetTask) {
    return yield* new TaskNotFoundError({ message: "Target task not found" });
  }

  const existing = yield* database.query((db) =>
    db
      .select({ id: taskRelationTable.id })
      .from(taskRelationTable)
      .where(
        and(
          eq(taskRelationTable.relationType, relationType),
          or(
            and(
              eq(taskRelationTable.sourceTaskId, sourceTaskId),
              eq(taskRelationTable.targetTaskId, targetTaskId),
            ),
            and(
              eq(taskRelationTable.sourceTaskId, targetTaskId),
              eq(taskRelationTable.targetTaskId, sourceTaskId),
            ),
          ),
        ),
      )
      .limit(1),
  );

  if (existing.length > 0) {
    return yield* new TaskRelationConflictError({
      message: "This relation already exists",
    });
  }

  if (relationType === "subtask") {
    // Depth is a per-board setting (1..4). Walk the existing subtask graph for
    // the source's board and reject the link when the resulting chain would be
    // deeper than the board allows.
    const [board] = yield* database.query((db) =>
      db
        .select({ subtaskDepthLimit: boardTable.subtaskDepthLimit })
        .from(boardTable)
        .where(eq(boardTable.id, sourceTask.boardId))
        .limit(1),
    );

    const depthLimit = clampSubtaskDepthLimit(board?.subtaskDepthLimit);

    const edges = yield* database.query((db) =>
      db
        .select({
          sourceTaskId: taskRelationTable.sourceTaskId,
          targetTaskId: taskRelationTable.targetTaskId,
        })
        .from(taskRelationTable)
        .where(eq(taskRelationTable.relationType, "subtask")),
    );

    if (
      exceedsSubtaskDepthLimit({
        edges,
        sourceTaskId,
        targetTaskId,
        depthLimit,
      })
    ) {
      return yield* new TaskRelationValidationError({
        message: subtaskDepthLimitMessage(depthLimit),
      });
    }
  }

  const [relation] = yield* database.query((db) =>
    db
      .insert(taskRelationTable)
      .values({
        sourceTaskId,
        targetTaskId,
        relationType,
      })
      .returning(),
  );

  if (!relation) {
    return yield* new TaskRelationOperationError({
      message: "Failed to create task relation",
    });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task-relation.created", {
        ...relation,
        taskId: sourceTaskId,
        boardId: sourceTask.boardId,
        userId,
      }),
    ),
  );

  return relation;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const createTaskRelation = (input: {
  sourceTaskId: string;
  targetTaskId: string;
  relationType: string;
  userId: string;
  organizationId: string;
}) => Effect.runPromise(createTaskRelationEffect(input));

export default createTaskRelation;
