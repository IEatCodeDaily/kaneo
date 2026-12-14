import { and, eq, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable, labelTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { syncLabelToGitea } from "../../plugins/gitea/utils/sync-label-to-gitea";
import { syncLabelToGitHub } from "../../plugins/github/utils/sync-label-to-github";
import { TaskNotFoundError } from "../../task/errors";
import { LabelResolutionError } from "../errors";

export const createLabelEffect = Effect.fn("label.createLabel")(function* (
  name: string,
  color: string,
  taskId: string | undefined,
  organizationId: string,
  userId: string,
) {
  const database = yield* Database;

  if (taskId) {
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

    if (task.organizationId !== organizationId) {
      return yield* new TaskNotFoundError({ message: "Task not found" });
    }

    const [inserted] = yield* database.query((db) =>
      db
        .insert(labelTable)
        .values({ name, color, taskId, organizationId: task.organizationId })
        .onConflictDoNothing({
          target: [labelTable.taskId, labelTable.name],
        })
        .returning(),
    );

    const label =
      inserted ??
      (yield* database.query((db) =>
        db.query.labelTable.findFirst({
          where: and(eq(labelTable.taskId, taskId), eq(labelTable.name, name)),
        }),
      ));

    if (!label) {
      return yield* new LabelResolutionError({
        message: "Failed to create or resolve label",
      });
    }

    if (inserted) {
      syncLabelToGitHub(taskId, name, color).catch((error) => {
        console.error("Failed to sync label to GitHub:", error);
      });
      syncLabelToGitea(taskId, name, color).catch((error) => {
        console.error("Failed to sync label to Gitea:", error);
      });

      yield* Effect.promise(() =>
        Promise.resolve(
          publishEvent("task.label_created", {
            boardId: task.boardId,
            taskId: task.id,
            userId: userId,
            type: "label_created",
          }),
        ),
      );
    }
    return label;
  }

  const [inserted] = yield* database.query((db) =>
    db
      .insert(labelTable)
      .values({ name, color, taskId: null, organizationId })
      .onConflictDoNothing({
        target: [labelTable.organizationId, labelTable.name],
        where: sql`${labelTable.taskId} is null`,
      })
      .returning(),
  );

  const label =
    inserted ??
    (yield* database.query((db) =>
      db.query.labelTable.findFirst({
        where: and(
          eq(labelTable.organizationId, organizationId),
          eq(labelTable.name, name),
          isNull(labelTable.taskId),
        ),
      }),
    ));

  if (!label) {
    return yield* new LabelResolutionError({
      message: "Failed to create or resolve label",
    });
  }

  return label;
});

/** Promise boundary for unmigrated callers (same signature as before). */
const createLabel = (
  name: string,
  color: string,
  taskId: string | undefined,
  organizationId: string,
  userId: string,
) =>
  Effect.runPromise(
    createLabelEffect(name, color, taskId, organizationId, userId),
  );

export default createLabel;
