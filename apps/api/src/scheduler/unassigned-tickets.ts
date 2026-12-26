import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  columnTable,
  organizationMemberTable,
  taskReminderSentTable,
  taskTable,
} from "../database/schema";
import { Database } from "../database/service";
import { createNotificationEffect } from "../notification/controllers/create-notification";
import { getEffectiveTeamMembersEffect } from "../team/effective-membership";
import { hasOwnerRole } from "../user/account-deletion";

const REMINDER_TYPE = "unassigned";

/** The people who answer for a board: its owner, else the organization's owners. */
const getBoardOwnerIdsEffect = Effect.fn("scheduler.getBoardOwnerIds")(
  function* (board: {
    organizationId: string;
    ownerId: string | null;
    ownerTeamId: string | null;
  }) {
    const database = yield* Database;
    const members = yield* database.query((db) =>
      db
        .select({
          userId: organizationMemberTable.userId,
          role: organizationMemberTable.role,
        })
        .from(organizationMemberTable)
        .where(
          eq(organizationMemberTable.organizationId, board.organizationId),
        ),
    );
    const team = board.ownerTeamId
      ? yield* getEffectiveTeamMembersEffect(board.ownerTeamId)
      : [];
    const owners = members.filter(
      ({ userId }) =>
        userId === board.ownerId ||
        team.some((member) => member.userId === userId),
    );
    // An empty team, or an owner who left, must not swallow the alert.
    return (
      owners.length > 0
        ? owners
        : members.filter(({ role }) => hasOwnerRole(role))
    ).map(({ userId }) => userId);
  },
);

/**
 * Alert a board's owner about open tickets nobody has (KFL-447). It looks at
 * the tickets instead of listening for events, so no way of losing an assignee
 * is missed: an import, a bulk edit, a deleted person or team.
 */
export const checkUnassignedTicketsEffect = Effect.fn(
  "scheduler.unassignedTickets",
)(function* () {
  const database = yield* Database;
  // Assigned again: the next time it has nobody is news.
  yield* database.query((db) =>
    db.delete(taskReminderSentTable).where(
      and(
        eq(taskReminderSentTable.reminderType, REMINDER_TYPE),
        inArray(
          taskReminderSentTable.taskId,
          db
            .select({ id: taskTable.id })
            .from(taskTable)
            .where(
              or(isNotNull(taskTable.userId), isNotNull(taskTable.teamId)),
            ),
        ),
      ),
    ),
  );
  const tickets = yield* database.query((db) =>
    db
      .select({
        id: taskTable.id,
        title: taskTable.title,
        number: taskTable.number,
        boardId: boardTable.id,
        boardName: boardTable.name,
        organizationId: boardTable.organizationId,
        ownerId: boardTable.ownerId,
        ownerTeamId: boardTable.ownerTeamId,
      })
      .from(taskTable)
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      // By status, because imported issues have no column id.
      .leftJoin(
        columnTable,
        and(
          eq(columnTable.boardId, taskTable.boardId),
          eq(columnTable.slug, taskTable.status),
        ),
      )
      .leftJoin(
        taskReminderSentTable,
        and(
          eq(taskReminderSentTable.taskId, taskTable.id),
          eq(taskReminderSentTable.reminderType, REMINDER_TYPE),
        ),
      )
      .where(
        and(
          isNull(taskTable.userId),
          isNull(taskTable.teamId),
          isNull(taskTable.archivedAt),
          isNull(taskTable.deletedAt),
          isNull(boardTable.archivedAt),
          or(isNull(columnTable.isFinal), eq(columnTable.isFinal, false)),
          isNull(taskReminderSentTable.id),
        ),
      ),
  );

  const byBoard = new Map<string, typeof tickets>();
  for (const ticket of tickets) {
    byBoard.set(ticket.boardId, [
      ...(byBoard.get(ticket.boardId) ?? []),
      ticket,
    ]);
  }
  for (const found of byBoard.values()) {
    // Two servers can run this job; only the one that records a ticket alerts.
    const recorded = yield* database.query((db) =>
      db
        .insert(taskReminderSentTable)
        .values(
          found.map(({ id }) => ({ taskId: id, reminderType: REMINDER_TYPE })),
        )
        .onConflictDoNothing({
          target: [
            taskReminderSentTable.taskId,
            taskReminderSentTable.reminderType,
          ],
        })
        .returning({ taskId: taskReminderSentTable.taskId }),
    );
    const ticket = found.find(({ id }) => id === recorded[0]?.taskId);
    if (!ticket) continue;
    // One alert per board, however many tickets lost their assignee at once.
    for (const userId of yield* getBoardOwnerIdsEffect(ticket)) {
      yield* createNotificationEffect({
        userId,
        type: "task_needs_assignee",
        eventData: {
          taskTitle: ticket.title,
          taskNumber: ticket.number,
          boardId: ticket.boardId,
          boardName: ticket.boardName,
          organizationId: ticket.organizationId,
          count: recorded.length,
        },
        resourceId: ticket.id,
        resourceType: "task",
      });
    }
  }
});
