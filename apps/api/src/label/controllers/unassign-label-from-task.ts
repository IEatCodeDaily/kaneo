import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable, labelTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { removeLabelFromGitHub } from "../../plugins/github/utils/sync-label-to-github";
import { TaskNotFoundError } from "../../task/errors";
import {
  LabelNotFoundError,
  LabelOperationError,
  LabelValidationError,
} from "../errors";

export const unassignLabelFromTaskEffect = Effect.fn(
  "label.unassignLabelFromTask",
)(function* (id: string, userId: string) {
  const database = yield* Database;

  const label = yield* database.query((db) =>
    db.query.labelTable.findFirst({
      where: (row, { eq: eqCol }) => eqCol(row.id, id),
    }),
  );

  if (!label) {
    return yield* new LabelNotFoundError({ message: "Label not found" });
  }

  if (!label.taskId) {
    return yield* new LabelValidationError({
      message: "Label is not assigned to a task",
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
      .where(eq(taskTable.id, label.taskId ?? ""))
      .limit(1),
  );

  if (!task) {
    return yield* new TaskNotFoundError({ message: "Task not found" });
  }

  const [updatedLabel] = yield* database.query((db) =>
    db
      .update(labelTable)
      .set({ taskId: null })
      .where(eq(labelTable.id, id))
      .returning(),
  );

  if (!updatedLabel) {
    return yield* new LabelOperationError({
      message: "Failed to detach label from task",
    });
  }

  if (label.taskId) {
    removeLabelFromGitHub(label.taskId, label.name).catch((error) => {
      console.error("Failed to remove label from GitHub:", error);
    });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task.label_unassigned", {
        label: updatedLabel,
        task,
        boardId: task.boardId,
        taskId: label.taskId,
        userId,
        type: "label_unassigned",
      }),
    ),
  );

  return updatedLabel;
});

/** Promise boundary (same signature as before the migration). */
const unassignLabelFromTask = (id: string, userId: string) =>
  Effect.runPromise(unassignLabelFromTaskEffect(id, userId));

export default unassignLabelFromTask;
