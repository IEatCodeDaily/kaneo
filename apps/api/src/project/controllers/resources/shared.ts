import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  dataTableTable,
  projectBoardTable,
  projectRepoTable,
  projectTableLinkTable,
  repoTable,
} from "../../../database/schema";
import { Database } from "../../../database/service";
import { HTTPException } from "../../../http-exception";
import { requireResourcePrivilege } from "../../../resource-access";
import { ProjectNotFoundError } from "../../errors";
import type { ProjectResourceType } from "../../project-resource-projection";

/** Controlled switch: exactly one typed association table per resource type. */
export const LINK_TABLE = {
  board: projectBoardTable,
  repo: projectRepoTable,
  table: projectTableLinkTable,
} as const;

export const RESOURCE_ID_COLUMN = {
  board: "boardId",
  repo: "repoId",
  table: "tableId",
} as const;

export const RESOURCE_TABLE = {
  board: boardTable,
  repo: repoTable,
  table: dataTableTable,
} as const;

/** Same-organization existence check; returns the typed Resource row or null. */
export const findResourceByTypeEffect = Effect.fn("project.findResourceByType")(
  function* (
    organizationId: string,
    resourceType: ProjectResourceType,
    resourceId: string,
  ) {
    const table = RESOURCE_TABLE[resourceType];
    const database = yield* Database;
    const [row] = yield* database.query((db) =>
      db
        .select()
        .from(table)
        .where(
          and(
            eq(table.id, resourceId),
            eq(table.organizationId, organizationId),
          ),
        )
        .limit(1),
    );
    return row ?? null;
  },
);

/** Promise boundary (same signature as before the migration). */
export async function findResourceByType(
  organizationId: string,
  resourceType: ProjectResourceType,
  resourceId: string,
) {
  return Effect.runPromise(
    findResourceByTypeEffect(organizationId, resourceType, resourceId),
  );
}

/** Trim optional display metadata; blank normalizes to NULL. */
export function normalizeNullable(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ("code" in error && error.code === "23505") return true;
  if ("cause" in error) return isUniqueViolation(error.cause);
  return false;
}

export const resourceNotFound = () =>
  new HTTPException(404, { message: "Resource not found" });

/**
 * KFL-368 Project guard: resource-privilege lattice on the Project itself
 * (beyond the organization-level `project:*` permission), matching the
 * no-leak convention of hiding an inaccessible Project with a uniform 404.
 */
export const assertProjectPrivilegeEffect = Effect.fn(
  "project.assertPrivilege",
)(function* (
  organizationId: string,
  projectId: string,
  userId: string,
  required: "view" | "edit",
) {
  const allowed = yield* Effect.promise(() =>
    requireResourcePrivilege({
      organizationId,
      resourceType: "project",
      resourceId: projectId,
      userId,
      required,
    }),
  );
  if (!allowed) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }
});

/** Promise boundary (same signature as before the migration). */
export async function assertProjectPrivilege(
  organizationId: string,
  projectId: string,
  userId: string,
  required: "view" | "edit",
): Promise<void> {
  await Effect.runPromise(
    assertProjectPrivilegeEffect(organizationId, projectId, userId, required),
  );
}
