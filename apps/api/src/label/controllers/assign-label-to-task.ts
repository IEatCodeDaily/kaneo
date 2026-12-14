import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable, labelTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import {
  removeLabelFromGitea,
  syncLabelToGitea,
} from "../../plugins/gitea/utils/sync-label-to-gitea";
import {
  removeLabelFromGitHub,
  syncLabelToGitHub,
} from "../../plugins/github/utils/sync-label-to-github";
import { TaskNotFoundError } from "../../task/errors";
import {
  LabelNotFoundError,
  LabelOperationError,
  LabelValidationError,
} from "../errors";

export const assignLabelToTaskEffect = Effect.fn("label.assignLabelToTask")(
  function* (id: string, taskId: string, userId: string) {
    const database = yield* Database;

    const label = yield* database.query((db) =>
      db.query.labelTable.findFirst({
        where: (row, { eq: eqCol }) => eqCol(row.id, id),
      }),
    );

    if (!label) {
      return yield* new LabelNotFoundError({ message: "Label not found" });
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

    if (label.organizationId && label.organizationId !== task.organizationId) {
      return yield* new LabelValidationError({
        message: "Label and task must belong to the same organization",
      });
    }

    const [updatedLabel] = yield* database.query((db) =>
      db
        .update(labelTable)
        .set({ taskId })
        .where(eq(labelTable.id, id))
        .returning(),
    );

    if (!updatedLabel) {
      return yield* new LabelOperationError({
        message: "Failed to attach label to task",
      });
    }

    if (label.taskId && label.taskId !== taskId) {
      removeLabelFromGitHub(label.taskId, label.name).catch((error) => {
        console.error("Failed to remove label from GitHub:", error);
      });
      removeLabelFromGitea(label.taskId, label.name).catch((error) => {
        console.error("Failed to remove label from Gitea:", error);
      });
    }

    syncLabelToGitHub(taskId, updatedLabel.name, updatedLabel.color).catch(
      (error) => {
        console.error("Failed to sync label to GitHub:", error);
      },
    );
    syncLabelToGitea(taskId, updatedLabel.name, updatedLabel.color).catch(
      (error) => {
        console.error("Failed to sync label to Gitea:", error);
      },
    );

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.label_assigned", {
          label: updatedLabel,
          task,
          boardId: task.boardId,
          taskId: task.id,
          userId,
          type: "label_assigned",
        }),
      ),
    );

    return updatedLabel;
  },
);

/** Promise boundary (same signature as before the migration). */
const assignLabelToTask = (id: string, taskId: string, userId: string) =>
  Effect.runPromise(assignLabelToTaskEffect(id, taskId, userId));

export default assignLabelToTask;
