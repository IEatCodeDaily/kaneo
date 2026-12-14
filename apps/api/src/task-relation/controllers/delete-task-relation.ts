import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskRelationTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { TaskRelationNotFoundError } from "../errors";

export const deleteTaskRelationEffect = Effect.fn(
  "task-relation.deleteTaskRelation",
)(function* (id: string, userId: string) {
  const database = yield* Database;

  const [rel] = yield* database.query((db) =>
    db
      .select({
        sourceTaskId: taskRelationTable.sourceTaskId,
        targetTaskId: taskRelationTable.targetTaskId,
      })
      .from(taskRelationTable)
      .where(eq(taskRelationTable.id, id))
      .limit(1),
  );

  if (!rel) {
    return yield* new TaskRelationNotFoundError({
      message: "Task relation not found",
    });
  }

  const [task] = yield* database.query((db) =>
    db
      .select({ boardId: taskTable.boardId })
      .from(taskTable)
      .where(eq(taskTable.id, rel.sourceTaskId))
      .limit(1),
  );

  const [relation] = yield* database.query((db) =>
    db
      .delete(taskRelationTable)
      .where(eq(taskRelationTable.id, id))
      .returning(),
  );

  if (!relation) {
    return yield* new TaskRelationNotFoundError({
      message: "Task relation not found",
    });
  }

  if (task) {
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task-relation.deleted", {
          ...relation,
          taskId: rel.sourceTaskId,
          sourceTaskId: rel.sourceTaskId,
          targetTaskId: rel.targetTaskId,
          boardId: task.boardId,
          userId,
        }),
      ),
    );
  }

  return relation;
});

/** Promise boundary (same signature as before the migration). */
const deleteTaskRelation = (id: string, userId: string) =>
  Effect.runPromise(deleteTaskRelationEffect(id, userId));

export default deleteTaskRelation;
