import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskTable, userTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import createNotification from "../../notification/controllers/create-notification";
import { deleteOrphanedAssets } from "../../storage/cleanup-assets";
import { parseMentionIds } from "../../utils/parse-mentions";
import { TaskNotFoundError, TaskOperationError } from "../errors";
import { appendDescriptionRevision } from "../utils/description-history";
import { ensureTaskFollowersEffect } from "./ensure-task-followers";

export const updateTaskDescriptionEffect = Effect.fn(
  "task.updateTaskDescription",
)(function* ({
  id,
  description,
  currentUserId,
}: {
  id: string;
  description: string;
  currentUserId: string;
}) {
  const database = yield* Database;
  const existingTask = yield* database.query((db) =>
    db.query.taskTable.findFirst({
      where: eq(taskTable.id, id),
    }),
  );

  if (!existingTask) {
    return yield* new TaskNotFoundError({ message: "Task not found" });
  }

  const [updatedTask] = yield* database.query((db) =>
    db
      .update(taskTable)
      .set({
        description,
        descriptionHistory:
          existingTask.description === description
            ? existingTask.descriptionHistory
            : appendDescriptionRevision(existingTask.descriptionHistory, {
                content: existingTask.description,
                editedAt: new Date().toISOString(),
                userId: currentUserId,
              }),
      })
      .where(eq(taskTable.id, id))
      .returning(),
  );

  if (!updatedTask) {
    return yield* new TaskOperationError({
      message: "Failed to update task description",
    });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task.description_changed", {
        taskId: updatedTask.id,
        boardId: updatedTask.boardId,
        userId: currentUserId,
        oldDescription: existingTask.description,
        newDescription: description,
        type: "description_changed",
      }),
    ),
  );

  deleteOrphanedAssets(existingTask.description, description, {
    taskId: id,
  }).catch(() => {});

  // Notify members newly @mentioned by this edit (skip ones already mentioned
  // in the previous description, and the editor themselves).
  const alreadyMentioned = new Set(parseMentionIds(existingTask.description));
  const newlyMentioned = parseMentionIds(description).filter(
    (mentionedId) =>
      mentionedId !== currentUserId && !alreadyMentioned.has(mentionedId),
  );

  if (newlyMentioned.length > 0) {
    yield* ensureTaskFollowersEffect({
      taskId: updatedTask.id,
      userIds: newlyMentioned,
    });
    const [editor] = yield* database.query((db) =>
      db
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, currentUserId)),
    );

    for (const mentionedId of newlyMentioned) {
      yield* Effect.promise(() =>
        Promise.resolve(
          createNotification({
            userId: mentionedId,
            type: "task_mention",
            eventData: {
              taskTitle: updatedTask.title,
              mentionerName: editor?.name ?? null,
            },
            resourceId: updatedTask.id,
            resourceType: "task",
          }),
        ),
      );
    }
  }

  return updatedTask;
});

/** Promise boundary (same signature as before the migration). */
const updateTaskDescription = (input: {
  id: string;
  description: string;
  currentUserId: string;
}) => Effect.runPromise(updateTaskDescriptionEffect(input));

export default updateTaskDescription;
