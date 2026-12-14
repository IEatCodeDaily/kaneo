import { and, eq, max } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  columnTable,
  taskTable,
  userTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { parseMentionIds } from "../../utils/parse-mentions";
import {
  TaskOperationError,
  TaskValidationError,
} from "../errors";
import {
  assertValidTaskStatusEffect,
  resolveStatusByTypeEffect,
} from "../validate-task-fields";
import { claimTaskNumbersIn } from "./claim-task-numbers";
import { ensureTaskFollowersEffect } from "./ensure-task-followers";
import { notifyDescriptionMentionsEffect } from "./notify-description-mentions";

export const createTaskEffect = Effect.fn("task.createTask")(
  function* ({
    boardId,
    currentUserId,
    userId,
    teamId,
    title,
    status,
    startDate,
    dueDate,
    description,
    priority,
  }: {
    boardId: string;
    currentUserId: string;
    userId?: string;
    teamId?: string;
    title: string;
    status: string;
    startDate?: Date;
    dueDate?: Date;
    description?: string;
    priority?: string;
  }) {
    const resolvedStatus =
      status || (yield* resolveStatusByTypeEffect(boardId, "unstarted")) || "to-do";
    const resolvedPriority = priority || "no-priority";

    yield* assertValidTaskStatusEffect(resolvedStatus, boardId);

    const database = yield* Database;

    // Resolve the board's default assignee when the caller didn't pass one.
    // An explicit userId or teamId always wins; only absent values inherit.
    let effectiveUserId = userId;
    let effectiveTeamId = teamId;
    if (!effectiveUserId && !effectiveTeamId) {
      const [board] = yield* database.query((db) =>
        db
          .select({
            defaultAssigneeId: boardTable.defaultAssigneeId,
            defaultAssigneeTeamId: boardTable.defaultAssigneeTeamId,
          })
          .from(boardTable)
          .where(eq(boardTable.id, boardId))
          .limit(1),
      );
      effectiveUserId = board?.defaultAssigneeId ?? undefined;
      effectiveTeamId = board?.defaultAssigneeTeamId ?? undefined;
    }

    const [assignee] = yield* database.query((db) =>
      db
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, effectiveUserId ?? "")),
    );

    const column = yield* database.query((db) =>
      db.query.columnTable.findFirst({
        where: and(
          eq(columnTable.boardId, boardId),
          eq(columnTable.slug, resolvedStatus),
        ),
      }),
    );

    const [maxPositionResult] = yield* database.query((db) =>
      db
        .select({ maxPosition: max(taskTable.position) })
        .from(taskTable)
        .where(
          and(
            eq(taskTable.boardId, boardId),
            column?.id
              ? eq(taskTable.columnId, column.id)
              : eq(taskTable.status, resolvedStatus),
          ),
        ),
    );

    const nextPosition = (maxPositionResult?.maxPosition ?? 0) + 1;

    const createdTask = yield* database.query((db) =>
      db.transaction(async (tx) => {
        // The claim returns null instead of raising: a typed error thrown
        // through the tx callback would abort it as a DatabaseError.
        const taskNumber = await claimTaskNumbersIn(tx, boardId, 1);
        if (taskNumber === null) {
          return null;
        }

        const [task] = await tx
          .insert(taskTable)
          .values({
            boardId,
            userId: effectiveUserId || null,
            teamId: effectiveTeamId || null,
            title: title || "",
            status: resolvedStatus,
            columnId: column?.id ?? null,
            startDate: startDate || null,
            dueDate: dueDate || null,
            description: description || "",
            priority: resolvedPriority,
            number: taskNumber,
            position: nextPosition,
          })
          .returning();

        return task;
      }),
    );

    if (!createdTask) {
      return yield* new TaskOperationError({
        message: "Failed to create task",
      });
    }

    /*
      Mentioning someone while WRITING a new ticket previously notified nobody:
      this path never looked at the description, while editing that same
      description afterwards did. Same helper as the edit path so the two cannot
      drift again.
    */
    const mentionedIds = parseMentionIds(createdTask.description);
    yield* ensureTaskFollowersEffect({
      taskId: createdTask.id,
      userIds: [currentUserId, effectiveUserId, ...mentionedIds],
    });
    if (mentionedIds.length > 0) {
      const [creator] = yield* database.query((db) =>
        db
          .select({ name: userTable.name })
          .from(userTable)
          .where(eq(userTable.id, currentUserId))
          .limit(1),
      );
      const [taskBoard] = yield* database.query((db) =>
        db
          .select({ organizationId: boardTable.organizationId })
          .from(boardTable)
          .where(eq(boardTable.id, createdTask.boardId))
          .limit(1),
      );

      yield* notifyDescriptionMentionsEffect({
        description: createdTask.description,
        actorId: currentUserId,
        taskId: createdTask.id,
        taskTitle: createdTask.title,
        actorName: creator?.name ?? null,
        boardId: createdTask.boardId,
        organizationId: taskBoard?.organizationId ?? null,
      });
    }

    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("task.created", {
          ...createdTask,
          taskId: createdTask.id,
          userId: createdTask.userId ?? "",
          currentUserId: currentUserId,
          type: "created",
          content: null,
        }),
      ),
    );

    return {
      ...createdTask,
      assigneeName: assignee?.name,
    };
  },
);

/** Promise boundary (same signature as before the migration). */
const createTask = (input: {
  boardId: string;
  currentUserId: string;
  userId?: string;
  teamId?: string;
  title: string;
  status: string;
  startDate?: Date;
  dueDate?: Date;
  description?: string;
  priority?: string;
}) => Effect.runPromise(createTaskEffect(input));

export default createTask;
