import { and, eq, isNotNull } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable, labelTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { removeLabelFromGitea } from "../../plugins/gitea/utils/sync-label-to-gitea";
import { removeLabelFromGitHub } from "../../plugins/github/utils/sync-label-to-github";
import { TaskNotFoundError } from "../../task/errors";
import { LabelNotFoundError, LabelValidationError } from "../errors";

export const deleteLabelEffect = Effect.fn("label.deleteLabel")(function* (
  id: string,
  userId: string,
) {
  const database = yield* Database;

  const label = yield* database.query((db) =>
    db.query.labelTable.findFirst({
      where: (row, { eq: eqCol }) => eqCol(row.id, id),
    }),
  );

  if (!label) {
    return yield* new LabelNotFoundError({ message: "Label not found" });
  }

  if (label.taskId) {
    // Task-level label: fetch task, delete with event + GitHub sync.
    // Hoisted so the narrowing survives into the query callback.
    const taskId = label.taskId;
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

    const [deletedLabel] = yield* database.query((db) =>
      db.delete(labelTable).where(eq(labelTable.id, id)).returning(),
    );

    if (!deletedLabel) {
      return yield* new LabelNotFoundError({ message: "Label not found" });
    }

    if (deletedLabel.taskId) {
      removeLabelFromGitHub(deletedLabel.taskId, deletedLabel.name).catch(
        (error) => {
          console.error("Failed to remove label from GitHub:", error);
        },
      );
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.label_deleted", {
          label: deletedLabel,
          task,
          boardId: task.boardId,
          taskId: task.id,
          userId,
          type: "label_deleted",
        }),
      ),
    );

    return deletedLabel;
  }

  if (!label.organizationId) {
    return yield* new LabelValidationError({
      message: "Label has no organization",
    });
  }
  // Hoisted so the narrowing survives into the query callbacks below.
  const organizationId = label.organizationId;

  // Organization-level label: delete the label and cascade to all task-level copies
  const [deletedLabel] = yield* database.query((db) =>
    db.delete(labelTable).where(eq(labelTable.id, id)).returning(),
  );

  if (!deletedLabel) {
    return yield* new LabelNotFoundError({ message: "Label not found" });
  }

  // Capture affected task-level labels before cascading so we have data
  // for events and provider sync
  const affectedLabels = yield* database.query((db) =>
    db
      .select({
        label: labelTable,
        taskId: taskTable.id,
        boardId: boardTable.id,
        organizationId: boardTable.organizationId,
      })
      .from(labelTable)
      .innerJoin(taskTable, eq(labelTable.taskId, taskTable.id))
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      .where(
        and(
          eq(labelTable.organizationId, organizationId),
          eq(labelTable.name, label.name),
          isNotNull(labelTable.taskId),
        ),
      ),
  );

  // Cascade: delete all task-level copies of this label so existing tasks lose it
  yield* database.query((db) =>
    db
      .delete(labelTable)
      .where(
        and(
          eq(labelTable.organizationId, organizationId),
          eq(labelTable.name, label.name),
          isNotNull(labelTable.taskId),
        ),
      ),
  );

  // Emit events and sync providers for each affected task
  for (const { label: l, taskId, boardId } of affectedLabels) {
    if (l.taskId) {
      removeLabelFromGitHub(l.taskId, l.name).catch((error) => {
        console.error("Failed to remove label from GitHub:", error);
      });
      removeLabelFromGitea(l.taskId, l.name).catch((error) => {
        console.error("Failed to remove label from Gitea:", error);
      });
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.label_deleted", {
          label: l,
          task: { id: taskId, boardId },
          boardId,
          taskId,
          userId,
          type: "label_deleted",
        }),
      ),
    );
  }

  return deletedLabel;
});

/** Promise boundary (same signature as before the migration). */
const deleteLabel = (id: string, userId: string) =>
  Effect.runPromise(deleteLabelEffect(id, userId));

export default deleteLabel;
