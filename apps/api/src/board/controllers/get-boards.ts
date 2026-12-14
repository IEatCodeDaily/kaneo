import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable } from "../../database/schema";
import { Database } from "../../database/service";
import { listAccessibleResourceIds } from "../../resource-access";

export const getBoardsEffect = Effect.fn("board.getBoards")(function* (
  organizationId: string,
  userId: string,
  includeArchived = false,
  teamId?: string | null,
) {
  const database = yield* Database;
  const boards = yield* database.query((db) =>
    db.query.boardTable.findMany({
      where: includeArchived
        ? eq(boardTable.organizationId, organizationId)
        : and(
            eq(boardTable.organizationId, organizationId),
            isNull(boardTable.archivedAt),
          ),
      /*
      KFL-190: archived boards rank LAST. `(archived_at is not null)` sorts
      false (active) before true (archived) ascending, so archiving a board
      demotes it without hiding it, and `createdAt` keeps a stable order
      within each group.
    */
      orderBy: [
        sql`(${boardTable.archivedAt} is not null)`,
        asc(boardTable.createdAt),
      ],
      with: {
        tasks: true,
        columns: { columns: { slug: true, isFinal: true } },
      },
    }),
  );

  const accessibleIds = new Set(
    yield* Effect.promise(() =>
      Promise.resolve(
        listAccessibleResourceIds({
          organizationId,
          resourceType: "board",
          userId,
          resourceIds: boards.map((board) => board.id),
          teamId,
        }),
      ),
    ),
  );

  const boardsWithStatistics = boards
    .filter((board) => accessibleIds.has(board.id))
    .map((board) => {
      /*
        #226: archived tasks are hidden everywhere except the backlog archive
        dropdown, so they must not distort board totals, completion percentage,
        deadline, or timeline span. Archive itself is NOT completion — the
        retained status decides that.
      */
      const activeTasks = board.tasks.filter((task) => task.archivedAt == null);
      const totalTasks = activeTasks.length;
      // Closed = the status row's is_final (custom closed statuses count too).
      const closedSlugs = new Set(
        board.columns.filter((col) => col.isFinal).map((col) => col.slug),
      );
      const completedTasks = activeTasks.filter((task) =>
        closedSlugs.has(task.status),
      ).length;
      const completionPercentage =
        totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

      const dueDate = activeTasks.reduce((earliest: Date | null, task) => {
        if (!earliest || (task.dueDate && task.dueDate < earliest))
          return task.dueDate;
        return earliest;
      }, null);

      /**
       * Span of the board on a timeline: from the earliest task start to the
       * latest task due date. `dueDate` above is deliberately left alone — it
       * is the *soonest* deadline and drives the "due" badge, which is a
       * different question from "how long does this board run".
       *
       * Tasks fall back to their due date when they have no start (and vice
       * versa) so a board with only one of the two still occupies a real span
       * rather than disappearing from the timeline.
       */
      let startsAt: Date | null = null;
      let endsAt: Date | null = null;
      for (const task of activeTasks) {
        const taskStart = task.startDate ?? task.dueDate;
        const taskEnd = task.dueDate ?? task.startDate;
        if (taskStart && (!startsAt || taskStart < startsAt))
          startsAt = taskStart;
        if (taskEnd && (!endsAt || taskEnd > endsAt)) endsAt = taskEnd;
      }

      return {
        ...board,
        statistics: {
          completionPercentage,
          totalTasks,
          dueDate,
          startsAt,
          endsAt,
        },
        archivedTasks: [],
        plannedTasks: [],
        // #55 added backlogColumns to the board-with-tasks shape; the list
        // payload carries it empty like the other task buckets.
        backlogColumns: [],
        columns: [],
      };
    });

  return boardsWithStatistics;
});

/** Promise boundary (same signature as before the migration). */
const getBoards = (
  organizationId: string,
  userId: string,
  includeArchived = false,
  teamId?: string | null,
) =>
  Effect.runPromise(
    getBoardsEffect(organizationId, userId, includeArchived, teamId),
  );

export default getBoards;
