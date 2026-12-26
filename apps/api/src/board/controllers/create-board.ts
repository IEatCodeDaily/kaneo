import { Effect } from "effect";
import { boardTable, columnTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  DEFAULT_STATUSES,
  isClosedStatusType,
} from "../../task/status-taxonomy";

/** Every board starts with the full default status set (one row per status). */
export const DEFAULT_PROJECT_COLUMNS = DEFAULT_STATUSES.map((status) => ({
  ...status,
  isFinal: isClosedStatusType(status.statusType),
}));

export const createBoardEffect = Effect.fn("board.createBoard")(function* (
  organizationId: string,
  name: string,
  icon: string,
  slug: string,
  creatorId?: string,
) {
  const database = yield* Database;

  return yield* database.query((db) =>
    db.transaction(async (tx) => {
      /*
        No `position` here on purpose. Upstream's reordering commit (207504dc)
        added `position: maxPosition === null ? 0 : maxPosition + 1` plus a `max`
        import, but never the query that computes `maxPosition` — so every board
        insert threw "maxPosition is not defined".

        The rest of that feature never landed in this fork: boardTable has no
        `position` field, no migration adds the column, and there is no board
        reorder endpoint. Sidebar order is reconciled client-side in
        reconcileSidebarOrder instead. Writing a column that does not exist would
        just move the 500 from JS to SQL.
      */
      const [createdBoard] = await tx
        .insert(boardTable)
        .values({
          organizationId,
          name,
          icon,
          slug,
          // Every board has a default assignee (KFL-447).
          defaultAssigneeId: creatorId,
        })
        .returning();

      if (createdBoard) {
        for (const col of DEFAULT_PROJECT_COLUMNS) {
          await tx.insert(columnTable).values({
            boardId: createdBoard.id,
            name: col.name,
            slug: col.slug,
            position: col.position,
            isFinal: col.isFinal,
            statusType: col.statusType,
            showOnBoard: col.showOnBoard,
          });
        }
      }

      return createdBoard;
    }),
  );
});

/** Promise boundary (same signature as before the migration). */
const createBoard = (
  organizationId: string,
  name: string,
  icon: string,
  slug: string,
  creatorId?: string,
) =>
  Effect.runPromise(
    createBoardEffect(organizationId, name, icon, slug, creatorId),
  );

export default createBoard;
