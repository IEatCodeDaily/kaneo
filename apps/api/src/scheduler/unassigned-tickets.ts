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
import { getResourcePrivilege, privilegeAllows } from "../resource-access";
import { getEffectiveTeamMembersEffect } from "../team/effective-membership";
import { hasOwnerRole } from "../user/account-deletion";
import { UNASSIGNED_REMINDER as REMINDER_TYPE } from "./reminder-timing";

/** Rows for each insert: PostgreSQL takes at most 65,535 values at once. */
const BATCH = 10_000;

/** The people who answer for a board: its owner, else the organization's owners. */
const getBoardOwnerIdsEffect = Effect.fn("scheduler.getBoardOwnerIds")(
  function* (board: {
    boardId: string;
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
    const able: string[] = [];
    for (const { userId } of owners) {
      const privilege = yield* Effect.tryPromise({
        try: () =>
          getResourcePrivilege({
            organizationId: board.organizationId,
            resourceType: "board",
            resourceId: board.boardId,
            userId,
          }),
        catch: (cause) => cause,
      });
      if (privilegeAllows(privilege, "view")) able.push(userId);
    }
    // An empty team, or an owner who left or cannot see the board, must not
    // swallow the alert.
    return able.length > 0
      ? able
      : members
          .filter(({ role }) => hasOwnerRole(role))
          .map(({ userId }) => userId);
  },
);

type Ticket = {
  id: string;
  title: string;
  number: number | null;
  boardId: string;
  boardName: string;
  organizationId: string;
  ownerId: string | null;
  ownerTeamId: string | null;
};

/** One alert for one board, however many tickets lost their assignee at once. */
const alertBoardEffect = Effect.fn("scheduler.alertBoard")(function* (
  found: [Ticket, ...Ticket[]],
) {
  const database = yield* Database;
  const owners = yield* getBoardOwnerIdsEffect(found[0]);
  const recorded: string[] = [];
  yield* Effect.gen(function* () {
    // Two servers can run this job; only the one that records a ticket alerts.
    for (let i = 0; i < found.length; i += BATCH) {
      const rows = yield* database.query((db) =>
        db
          .insert(taskReminderSentTable)
          .values(
            found
              .slice(i, i + BATCH)
              .map(({ id }) => ({ taskId: id, reminderType: REMINDER_TYPE })),
          )
          .onConflictDoNothing({
            target: [
              taskReminderSentTable.taskId,
              taskReminderSentTable.reminderType,
            ],
          })
          .returning({ taskId: taskReminderSentTable.taskId }),
      );
      for (const { taskId } of rows) recorded.push(taskId);
    }
    const ticket = found.find(({ id }) => id === recorded[0]);
    if (!ticket) return;
    // One owner who cannot be told must not keep it from the others.
    const [told, failures] = yield* Effect.partition(owners, (userId) =>
      createNotificationEffect({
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
      }),
    );
    if (failures.length === 0) return;
    if (told.length === 0) return yield* Effect.fail(failures[0]);
    console.error("Failed to tell some owners about unassigned tickets", {
      boardId: ticket.boardId,
      failures,
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        // Nobody heard: forget the tickets, so that the next run tries again.
        // ponytail: if the database is gone, this fails too and the alert is
        // lost; record and notify in one transaction if that ever matters.
        for (let i = 0; i < recorded.length; i += BATCH) {
          yield* database.query((db) =>
            db
              .delete(taskReminderSentTable)
              .where(
                and(
                  eq(taskReminderSentTable.reminderType, REMINDER_TYPE),
                  inArray(
                    taskReminderSentTable.taskId,
                    recorded.slice(i, i + BATCH),
                  ),
                ),
              ),
          );
        }
        return yield* Effect.fail(error);
      }),
    ),
  );
});

/**
 * Alert a board's owner about open tickets nobody has (KFL-447). It looks at
 * the tickets instead of listening for events, so every way of losing an
 * assignee counts: an import, a bulk edit, a deleted person or team. A ticket
 * that was given to somebody and taken back between two runs is not news.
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

  const byBoard = new Map<string, [Ticket, ...Ticket[]]>();
  for (const ticket of tickets) {
    const found = byBoard.get(ticket.boardId);
    if (found) found.push(ticket);
    else byBoard.set(ticket.boardId, [ticket]);
  }
  for (const [boardId, found] of byBoard) {
    yield* alertBoardEffect(found).pipe(
      Effect.catch((error) => {
        console.error("Failed to alert about unassigned tickets", {
          boardId,
          error,
        });
        return Effect.void;
      }),
    );
  }
});
