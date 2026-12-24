import { eq } from "drizzle-orm";
import { Data, Effect } from "effect";
import type { Context } from "../context";
import { boardTable, dataTableTable, taskTable } from "../database/schema";
import { Database } from "../database/service";
import { requireResourcePrivilege } from "../resource-access";
import { hasOrganizationPermission } from "../utils/require-organization-permission";

/**
 * Permission enforcement for MCP task tools (#38).
 *
 * MCP tools are invoked outside the Hono request pipeline, so the
 * `organizationAccess` / `requireOrganizationPermission` middlewares cannot be
 * mounted directly. Rather than reimplementing the rules (and drifting from the
 * HTTP API), we reuse `hasOrganizationPermission` verbatim by handing it a
 * minimal context carrying the same `userId` / `organizationId` keys the
 * middleware would have set. A tool that skips this check is a
 * privilege-escalation bug.
 */
export type McpPermissionMap = Record<string, string[]>;

/**
 * Guard rejection. These never map through an HTTP route (MCP tool handlers
 * render them as tool-error text via `message`), so the exact pre-migration
 * message is the contract; 403 is the dominant face should one ever bridge.
 */
export class McpPermissionError extends Data.TaggedError("McpPermissionError")<{
  readonly message: string;
}> {
  static status = 403;
}

function permissionContext(userId: string, organizationId: string): Context {
  const values: Record<string, unknown> = { userId, organizationId };
  return {
    get: (key: string) => values[key],
    set: (key: string, value: unknown) => {
      values[key] = value;
    },
  } as unknown as Context;
}

/** Resolve the organization owning a board. */
export const getOrganizationIdForBoardEffect = Effect.fn(
  "mcp.getOrganizationIdForBoard",
)(function* (boardId: string) {
  const database = yield* Database;
  const [board] = yield* database.query((db) =>
    db
      .select({ organizationId: boardTable.organizationId })
      .from(boardTable)
      .where(eq(boardTable.id, boardId))
      .limit(1),
  );
  return board?.organizationId ?? null;
});

/** Resolve the organization owning a task, via its board. */
export const getOrganizationIdForTaskEffect = Effect.fn(
  "mcp.getOrganizationIdForTask",
)(function* (taskId: string) {
  const database = yield* Database;
  const [task] = yield* database.query((db) =>
    db
      .select({ organizationId: boardTable.organizationId })
      .from(taskTable)
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      .where(eq(taskTable.id, taskId))
      .limit(1),
  );
  return task?.organizationId ?? null;
});

/** Resolve the organization owning a data table. */
export const getOrganizationIdForTableEffect = Effect.fn(
  "mcp.getOrganizationIdForTable",
)(function* (tableId: string) {
  const database = yield* Database;
  const [table] = yield* database.query((db) =>
    db
      .select({ organizationId: dataTableTable.organizationId })
      .from(dataTableTable)
      .where(eq(dataTableTable.id, tableId))
      .limit(1),
  );
  return table?.organizationId ?? null;
});

/**
 * Fails unless `userId` holds every requested permission in `organizationId`.
 */
export const assertMcpPermissionEffect = Effect.fn("mcp.assertMcpPermission")(
  function* (
    userId: string,
    organizationId: string | null,
    permissions: McpPermissionMap,
  ) {
    if (!userId) {
      return yield* new McpPermissionError({
        message: "Unauthorized: no user for this MCP session.",
      });
    }
    if (!organizationId) {
      return yield* new McpPermissionError({
        message: "Resource not found or not accessible to this user.",
      });
    }

    const allowed = yield* Effect.promise(() =>
      Promise.resolve(
        hasOrganizationPermission(
          permissionContext(userId, organizationId),
          permissions,
        ),
      ),
    );

    if (!allowed) {
      const described = Object.entries(permissions)
        .map(([resource, actions]) => `${resource}:${actions.join(",")}`)
        .join(" ");
      return yield* new McpPermissionError({
        message: `Forbidden: missing required permission (${described}).`,
      });
    }
  },
);

/** Guard for tools addressed by task id. */
export const assertTaskPermissionEffect = Effect.fn("mcp.assertTaskPermission")(
  function* (userId: string, taskId: string, permissions: McpPermissionMap) {
    const organizationId = yield* getOrganizationIdForTaskEffect(taskId);
    yield* assertMcpPermissionEffect(userId, organizationId, permissions);
    return organizationId as string;
  },
);

/** Guard for tools addressed by board id. */
export const assertBoardPermissionEffect = Effect.fn(
  "mcp.assertBoardPermission",
)(function* (userId: string, boardId: string, permissions: McpPermissionMap) {
  const organizationId = yield* getOrganizationIdForBoardEffect(boardId);
  yield* assertMcpPermissionEffect(userId, organizationId, permissions);
  return organizationId as string;
});

/**
 * Guard for tools addressed by a data table. Mirrors the REST data-table
 * routes exactly: the table must live in `organizationId` and the caller's
 * resource privilege must rank at or above `required` (view < edit < manage),
 * the same lattice `tablePrivilege()` enforces on the HTTP side.
 */
export const assertTablePermissionEffect = Effect.fn(
  "mcp.assertTablePermission",
)(function* (
  userId: string,
  organizationId: string,
  tableId: string,
  required: "view" | "edit" | "manage",
) {
  if (!userId) {
    return yield* new McpPermissionError({
      message: "Unauthorized: no user for this MCP session.",
    });
  }
  const tableOrganizationId = yield* getOrganizationIdForTableEffect(tableId);
  if (!tableOrganizationId || tableOrganizationId !== organizationId) {
    // Same non-leaking semantics as the REST route's 404: a hidden or
    // foreign table must not confirm its existence.
    return yield* new McpPermissionError({
      message: "Resource not found or not accessible to this user.",
    });
  }
  const allowed = yield* Effect.promise(() =>
    Promise.resolve(
      requireResourcePrivilege({
        organizationId,
        resourceType: "table",
        resourceId: tableId,
        userId,
        required,
      }),
    ),
  );
  if (!allowed) {
    return yield* new McpPermissionError({
      message: `Forbidden: table requires ${required} privilege.`,
    });
  }
});

/** Promise boundaries — the faces the MCP tool guards consume. */
export const getOrganizationIdForBoard = (boardId: string) =>
  Effect.runPromise(getOrganizationIdForBoardEffect(boardId));

export const getOrganizationIdForTask = (taskId: string) =>
  Effect.runPromise(getOrganizationIdForTaskEffect(taskId));

export const getOrganizationIdForTable = (tableId: string) =>
  Effect.runPromise(getOrganizationIdForTableEffect(tableId));

export const assertMcpPermission = (
  userId: string,
  organizationId: string | null,
  permissions: McpPermissionMap,
) =>
  Effect.runPromise(
    assertMcpPermissionEffect(userId, organizationId, permissions),
  );

export const assertTaskPermission = (
  userId: string,
  taskId: string,
  permissions: McpPermissionMap,
) => Effect.runPromise(assertTaskPermissionEffect(userId, taskId, permissions));

export const assertBoardPermission = (
  userId: string,
  boardId: string,
  permissions: McpPermissionMap,
) =>
  Effect.runPromise(assertBoardPermissionEffect(userId, boardId, permissions));

export const assertTablePermission = (
  userId: string,
  organizationId: string,
  tableId: string,
  required: "view" | "edit" | "manage",
) =>
  Effect.runPromise(
    assertTablePermissionEffect(userId, organizationId, tableId, required),
  );
