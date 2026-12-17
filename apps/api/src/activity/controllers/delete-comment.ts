import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { activityTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { deleteOrphanedAssets } from "../../storage/cleanup-assets";
import { CommentNotFoundError } from "../errors";

export const deleteCommentEffect = Effect.fn("activity.deleteComment")(
  function* (userId: string, id: string) {
    const database = yield* Database;
    const [existing] = yield* database.query((db) =>
      db
        .select({
          id: activityTable.id,
          content: activityTable.content,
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

    const [deletedComment] = yield* database.query((db) =>
      db
        .delete(activityTable)
        .where(
          and(
            eq(activityTable.id, id),
            eq(activityTable.userId, userId),
            eq(activityTable.type, "comment"),
          ),
        )
        .returning(),
    );

    if (!deletedComment) {
      return yield* new CommentNotFoundError({
        message: "Comment not found or you are not the author",
      });
    }

    const [task] = yield* database.query((db) =>
      db
        .select({ boardId: taskTable.boardId })
        .from(taskTable)
        .where(eq(taskTable.id, deletedComment.taskId))
        .limit(1),
    );

    if (task) {
      yield* Effect.promise(() =>
        Promise.resolve(
          publishEvent("comment.deleted", {
            ...deletedComment,
            boardId: task.boardId,
            userId,
          }),
        ),
      );
    }

    deleteOrphanedAssets(existing.content, null, {
      taskId: existing.taskId,
    }).catch(() => {});

    return deletedComment;
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
const deleteComment = (userId: string, id: string) =>
  Effect.runPromise(deleteCommentEffect(userId, id));

export default deleteComment;
