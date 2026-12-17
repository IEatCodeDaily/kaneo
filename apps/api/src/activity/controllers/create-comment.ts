import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  activityTable,
  boardTable,
  externalLinkTable,
  repoIssueTable,
  repoTable,
  taskRepoItemLinkTable,
  taskTable,
  userTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { createNotificationEffect } from "../../notification/controllers/create-notification";
import { getTaskNotificationRecipientIdsEffect } from "../../notification/task-notification-recipients";
import { createGitHubItemCommentEffect } from "../../repo/controllers/manage-github-repo";
import { ensureTaskFollowersEffect } from "../../task/controllers/ensure-task-followers";
import { parseMentionIds } from "../../utils/parse-mentions";
import { ActivityOperationError } from "../errors";

export const createCommentEffect = Effect.fn("activity.createComment")(
  function* (taskId: string, userId: string, content: string) {
    const database = yield* Database;
    const [activity] = yield* database.query((db) =>
      db
        .insert(activityTable)
        .values({
          taskId,
          type: "comment",
          userId,
          content,
        })
        .returning(),
    );

    if (!activity) {
      return yield* new ActivityOperationError({
        message: "Failed to create activity",
      });
    }

    const [user] = yield* database.query((db) =>
      db
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, userId)),
    );

    const [task] = yield* database.query((db) =>
      db
        .select({
          assigneeId: taskTable.userId,
          boardId: taskTable.boardId,
          title: taskTable.title,
          organizationId: boardTable.organizationId,
        })
        .from(taskTable)
        .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
        .where(eq(taskTable.id, taskId)),
    );

    if (task) {
      yield* Effect.promise(() =>
        Promise.resolve(
          publishEvent("comment.created", {
            ...activity,
            comment: content,
            authorName: user?.name ?? null,
            boardId: task.boardId,
          }),
        ),
      );
    }

    const [syncedIssue] = yield* database.query((db) =>
      db
        .select({ repoId: repoTable.id, number: repoIssueTable.number })
        .from(taskRepoItemLinkTable)
        .innerJoin(
          repoIssueTable,
          eq(taskRepoItemLinkTable.repoIssueId, repoIssueTable.id),
        )
        .innerJoin(repoTable, eq(repoIssueTable.repoId, repoTable.id))
        .where(
          and(
            eq(taskRepoItemLinkTable.taskId, taskId),
            eq(taskRepoItemLinkTable.syncEnabled, true),
          ),
        )
        .limit(1),
    );
    const [integrationLink] = yield* database.query((db) =>
      db
        .select({ id: externalLinkTable.id })
        .from(externalLinkTable)
        .where(
          and(
            eq(externalLinkTable.taskId, taskId),
            eq(externalLinkTable.resourceType, "issue"),
          ),
        )
        .limit(1),
    );
    if (syncedIssue && !integrationLink) {
      yield* createGitHubItemCommentEffect({
        repoId: syncedIssue.repoId,
        number: syncedIssue.number,
        body: content,
        userId,
      });
    }

    // Notify any organization members @mentioned in the comment (not the author).
    const mentionedIds = parseMentionIds(content).filter((id) => id !== userId);
    yield* ensureTaskFollowersEffect({
      taskId,
      userIds: [userId, ...mentionedIds],
    });
    for (const mentionedId of mentionedIds) {
      yield* createNotificationEffect({
        userId: mentionedId,
        type: "task_mention",
        eventData: {
          taskTitle: task?.title ?? null,
          mentionerName: user?.name ?? null,
          boardId: task?.boardId ?? null,
          organizationId: task?.organizationId ?? null,
        },
        resourceId: taskId,
        resourceType: "task",
      });
    }

    if (task) {
      const recipients = yield* getTaskNotificationRecipientIdsEffect({
        taskId,
        actorId: userId,
        directUserIds: [task.assigneeId],
      });
      const commentRecipients = recipients.filter(
        (recipientId) => !mentionedIds.includes(recipientId),
      );
      yield* Effect.all(
        commentRecipients.map((recipientId) =>
          createNotificationEffect({
            userId: recipientId,
            type: "task_comment",
            eventData: {
              taskTitle: task.title,
              commenterName: user?.name ?? null,
              commentPreview: content.slice(0, 160),
              boardId: task.boardId,
              organizationId: task.organizationId,
            },
            resourceId: taskId,
            resourceType: "task",
          }),
        ),
        { concurrency: "unbounded" },
      );
    }

    return activity;
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
const createComment = (taskId: string, userId: string, content: string) =>
  Effect.runPromise(createCommentEffect(taskId, userId, content));

export default createComment;
