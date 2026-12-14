import { and, asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { HTTPException } from "hono/http-exception";
import { columnTable } from "../database/schema";
import { Database } from "../database/service";
import { TaskValidationError } from "./errors";
import {
  compareStatuses,
  pickStatusByType,
  type StatusType,
} from "./status-taxonomy";

export const VALID_PRIORITIES = [
  "no-priority",
  "low",
  "medium",
  "high",
  "urgent",
] as const;

export function assertValidPriority(priority: string): void {
  if (!(VALID_PRIORITIES as readonly string[]).includes(priority)) {
    throw new HTTPException(400, {
      message: `Invalid priority "${priority}". Valid values: ${VALID_PRIORITIES.join(", ")}`,
    });
  }
}

/**
 * Effect twin of `assertValidPriority` for Effect programs; the sync twin
 * stays for plain call sites. Kept as the one sanctioned throw in this file:
 * it is a pure validator whose HTTPException survives the runRoute bridge
 * byte-identically (toHttpException passes HTTPException through).
 */
export const assertValidPriorityEffect = Effect.fn("task.assertValidPriority")(
  function* (priority: string) {
    if (!(VALID_PRIORITIES as readonly string[]).includes(priority)) {
      return yield* new TaskValidationError({
        message: `Invalid priority "${priority}". Valid values: ${VALID_PRIORITIES.join(", ")}`,
      });
    }
  },
);

/** A board's statuses in display order (type rank, then position). */
export const getBoardStatusesEffect = Effect.fn("task.getBoardStatuses")(
  function* (boardId: string) {
    const database = yield* Database;
    const rows = yield* database.query((db) =>
      db
        .select({
          id: columnTable.id,
          slug: columnTable.slug,
          statusType: columnTable.statusType,
          position: columnTable.position,
          isFinal: columnTable.isFinal,
        })
        .from(columnTable)
        .where(eq(columnTable.boardId, boardId))
        .orderBy(asc(columnTable.position)),
    );
    return rows.sort(compareStatuses);
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
export async function getBoardStatuses(boardId: string) {
  return Effect.runPromise(getBoardStatusesEffect(boardId));
}

/** Every status is a board row: the valid statuses are the board's slugs. */
export const getValidTaskStatusesEffect = Effect.fn(
  "task.getValidTaskStatuses",
)(function* (boardId: string) {
  const statuses = yield* getBoardStatusesEffect(boardId);
  return statuses.map((status) => status.slug);
});

/** Promise boundary for unmigrated callers (same signature as before). */
export async function getValidTaskStatuses(boardId: string): Promise<string[]> {
  return Effect.runPromise(getValidTaskStatusesEffect(boardId));
}

export const assertValidTaskStatusEffect = Effect.fn(
  "task.assertValidTaskStatus",
)(function* (status: string, boardId: string) {
  const validStatuses = yield* getValidTaskStatusesEffect(boardId);

  if (!validStatuses.includes(status)) {
    return yield* new TaskValidationError({
      message: `Invalid status "${status}". Valid statuses for this board: ${validStatuses.join(", ")}`,
    });
  }
});

/** Promise boundary for unmigrated callers (same signature as before). */
export async function assertValidTaskStatus(
  status: string,
  boardId: string,
): Promise<void> {
  return Effect.runPromise(assertValidTaskStatusEffect(status, boardId));
}

/**
 * The board's status for a type — the seeded slug when present, else the
 * first row of that type. Replaces every hardcoded fallback slug. Every board
 * keeps ≥1 row per type (delete/re-type guards), so this only misses on a
 * board created outside the API; callers fall back to their old literal then.
 */
export const resolveStatusByTypeEffect = Effect.fn("task.resolveStatusByType")(
  function* (boardId: string, statusType: StatusType) {
    const statuses = yield* getBoardStatusesEffect(boardId);
    return pickStatusByType(statuses, statusType)?.slug;
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
export async function resolveStatusByType(
  boardId: string,
  statusType: StatusType,
): Promise<string | undefined> {
  return Effect.runPromise(resolveStatusByTypeEffect(boardId, statusType));
}

/**
 * Whether a status closes a ticket on this board — its row's `is_final`.
 * Never a slug list: a custom closed status ("Won't fix") must count.
 */
export const isStatusClosedEffect = Effect.fn("task.isStatusClosed")(function* (
  boardId: string,
  slug: string,
) {
  const database = yield* Database;
  const [row] = yield* database.query((db) =>
    db
      .select({ isFinal: columnTable.isFinal })
      .from(columnTable)
      .where(and(eq(columnTable.boardId, boardId), eq(columnTable.slug, slug)))
      .limit(1),
  );
  return row?.isFinal === true;
});

/** Promise boundary for unmigrated callers (same signature as before). */
export async function isStatusClosed(
  boardId: string,
  slug: string,
): Promise<boolean> {
  return Effect.runPromise(isStatusClosedEffect(boardId, slug));
}

export function coerceStatus(
  status: string,
  validStatuses: string[],
  fallbackStatus: string,
): { status: string; warning?: string } {
  if (validStatuses.includes(status)) {
    return { status };
  }
  return {
    status: fallbackStatus,
    warning: `Unknown status "${status}" mapped to "${fallbackStatus}"`,
  };
}

export function coercePriority(priority: string): {
  priority: string;
  warning?: string;
} {
  if ((VALID_PRIORITIES as readonly string[]).includes(priority)) {
    return { priority };
  }
  return {
    priority: "no-priority",
    warning: `Unknown priority "${priority}" mapped to "no-priority"`,
  };
}
