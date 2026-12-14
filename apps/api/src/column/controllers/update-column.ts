import { and, count, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { columnTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  isClosedStatusType,
  isStatusType,
  STATUS_TYPES,
} from "../../task/status-taxonomy";
import {
  StatusConflictError,
  StatusNotFoundError,
  StatusOperationError,
  StatusValidationError,
} from "../errors";

/**
 * Every board keeps at least one status of each type — by-type fallbacks
 * (create default, Move to Backlog, forge close) resolve against it. Fails
 * with 409 when `column` is the last of its type. Shared by delete + re-type.
 */
export const assertNotLastOfTypeEffect = Effect.fn(
  "column.assertNotLastOfType",
)(function* (column: { boardId: string; statusType: string; name: string }) {
  const database = yield* Database;
  const [row] = yield* database.query((db) =>
    db
      .select({ n: count() })
      .from(columnTable)
      .where(
        and(
          eq(columnTable.boardId, column.boardId),
          eq(columnTable.statusType, column.statusType),
        ),
      ),
  );
  if ((row?.n ?? 0) <= 1) {
    return yield* new StatusConflictError({
      message: `"${column.name}" is the board's only ${column.statusType} status. Add another ${column.statusType} status first.`,
    });
  }
});

export const updateColumnEffect = Effect.fn("column.updateColumn")(function* (
  id: string,
  data: {
    name?: string;
    icon?: string | null;
    color?: string | null;
    statusType?: string;
    showOnBoard?: boolean;
  },
) {
  const database = yield* Database;

  const existing = yield* database.query((db) =>
    db.query.columnTable.findFirst({
      where: eq(columnTable.id, id),
    }),
  );

  if (!existing) {
    return yield* new StatusNotFoundError({ message: "Status not found" });
  }

  const retype =
    data.statusType !== undefined && data.statusType !== existing.statusType;
  let retypedPosition = existing.position;

  if (retype) {
    if (!isStatusType(data.statusType)) {
      return yield* new StatusValidationError({
        message: `Invalid statusType. Valid types: ${STATUS_TYPES.join(", ")}`,
      });
    }
    yield* assertNotLastOfTypeEffect(existing);
    // Positions are per type: a re-typed status joins the end of its new group.
    // Hoisted so the narrowing from isStatusType survives into the query callback.
    const statusType = data.statusType;
    const [maxPos] = yield* database.query((db) =>
      db
        .select({
          maxPosition: sql<number>`COALESCE(MAX(${columnTable.position}), -1)`,
        })
        .from(columnTable)
        .where(
          and(
            eq(columnTable.boardId, existing.boardId),
            eq(columnTable.statusType, statusType),
          ),
        ),
    );
    retypedPosition = (maxPos?.maxPosition ?? -1) + 1;
  }

  const [updated] = yield* database.query((db) =>
    db
      .update(columnTable)
      .set({
        ...(data.name !== undefined && { name: data.name }),
        ...(data.icon !== undefined && { icon: data.icon }),
        ...(data.color !== undefined && { color: data.color }),
        ...(data.showOnBoard !== undefined && {
          showOnBoard: data.showOnBoard,
        }),
        ...(retype && {
          statusType: data.statusType,
          isFinal: isClosedStatusType(data.statusType ?? null),
          position: retypedPosition,
        }),
      })
      .where(eq(columnTable.id, id))
      .returning(),
  );

  if (!updated) {
    return yield* new StatusOperationError({
      message: "Failed to update status",
    });
  }

  return updated;
});

/** Promise boundary (same signature as before the migration). */
const updateColumn = (
  id: string,
  data: {
    name?: string;
    icon?: string | null;
    color?: string | null;
    statusType?: string;
    showOnBoard?: boolean;
  },
) => Effect.runPromise(updateColumnEffect(id, data));

export default updateColumn;
