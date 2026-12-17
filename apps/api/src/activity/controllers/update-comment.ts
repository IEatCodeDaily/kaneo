import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { activityTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { deleteOrphanedAssets } from "../../storage/cleanup-assets";
import { CommentNotFoundError } from "../errors";

export const updateCommentEffect = Effect.fn("activity.updateComment")(
  function* (userId: string, id: string, content: string) {
    const database = yield* Database;
    const [existing] = yield* database.query((db) =>
      db
        .select({
          id: activityTable.id,
          content: activityTable.content,
          editHistory: activityTable.editHistory,
          taskId: activityTable.taskId,
        })
        .from(activityTable)
        .where(
          and(
            eq(activityTable.id, id),
            eq(activityTable.userId, userId),
            eq(activityTable.type, "comment"),
          ),
        )
        .limit(1),
    );

    if (!existing) {
      return yield* new CommentNotFoundError({
        message: "Comment not found or you are not the author",
      });
    }

    const [updated] = yield* database.query((db) =>
      db
        .update(activityTable)
        .set({
          content,
          editHistory:
            existing.content === content
              ? existing.editHistory
              : [
                  ...existing.editHistory,
                  {
                    content: existing.content ?? "",
                    editedAt: new Date().toISOString(),
                    userId,
                  },
                ],
        })
        .where(
          and(
            eq(activityTable.id, id),
            eq(activityTable.userId, userId),
            eq(activityTable.type, "comment"),
          ),
        )
        .returning(),
    );

    if (!updated) {
      return yield* new CommentNotFoundError({
        message: "Comment not found or you are not the author",
      });
    }

    const [task] = yield* database.query((db) =>
      db
        .select({ boardId: taskTable.boardId })
        .from(taskTable)
        .where(eq(taskTable.id, updated.taskId))
        .limit(1),
    );

    if (task) {
      yield* Effect.promise(() =>
        Promise.resolve(
          publishEvent("comment.updated", {
            ...updated,
            boardId: task.boardId,
            userId,
          }),
        ),
      );
    }

    deleteOrphanedAssets(existing.content, content, {
      taskId: existing.taskId,
    }).catch(() => {});

    return updated;
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
const updateComment = (userId: string, id: string, content: string) =>
  Effect.runPromise(updateCommentEffect(userId, id, content));

export default updateComment;
