import { Effect } from "effect";
import createNotification from "../../notification/controllers/create-notification";
import { parseMentionIds } from "../../utils/parse-mentions";
import { ensureTaskFollowersEffect } from "./ensure-task-followers";

type NotifyDescriptionMentionsInput = {
  description?: string | null;
  actorId: string;
  taskId: string;
  taskTitle?: string | null;
  actorName?: string | null;
  boardId?: string | null;
  organizationId?: string | null;
};

/**
 * Fire task_mention notifications for everyone @mentioned in a description.
 *
 * Extracted so the CREATE path can reuse the exact behaviour the edit path
 * already had. Mentioning someone while writing a new ticket previously
 * notified nobody — create-task never looked at the description — while
 * editing that same description afterwards worked. That split is invisible to
 * a user and made the feature look broken at the first moment they tried it.
 *
 * The author is always excluded: mentioning yourself must not ping you.
 */
export const notifyDescriptionMentionsEffect = Effect.fn(
  "task.notifyDescriptionMentions",
)(function* ({
  description,
  actorId,
  taskId,
  taskTitle,
  actorName,
  boardId,
  organizationId,
}: NotifyDescriptionMentionsInput) {
  const mentionedIds = parseMentionIds(description).filter(
    (id) => id !== actorId,
  );

  yield* ensureTaskFollowersEffect({ taskId, userIds: mentionedIds });

  for (const mentionedId of mentionedIds) {
    yield* Effect.promise(() =>
      Promise.resolve(
        createNotification({
          userId: mentionedId,
          type: "task_mention",
          eventData: {
            taskTitle: taskTitle ?? null,
            mentionerName: actorName ?? null,
            boardId: boardId ?? null,
            organizationId: organizationId ?? null,
          },
          resourceId: taskId,
          resourceType: "task",
        }),
      ),
    );
  }

  return mentionedIds;
});

/** Promise boundary (same signature as before the migration). */
const notifyDescriptionMentions = (input: NotifyDescriptionMentionsInput) =>
  Effect.runPromise(notifyDescriptionMentionsEffect(input));

export { notifyDescriptionMentions };
export default notifyDescriptionMentions;
