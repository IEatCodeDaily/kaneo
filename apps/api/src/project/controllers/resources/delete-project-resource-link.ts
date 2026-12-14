import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../../database/service";
import {
  projectBoardTable,
  projectRepoTable,
  projectTableLinkTable,
} from "../../../database/schema";
import { publishEvent } from "../../../events";
import { requireResourcePrivilege } from "../../../resource-access";
import { ProjectResourceLinkNotFoundError } from "../../errors";
import type { ProjectResourceType } from "../../project-resource-projection";
import { assertProjectPrivilegeEffect } from "./shared";

export type DeleteProjectResourceLinkInput = {
  organizationId: string;
  projectId: string;
  linkId: string;
  userId: string;
};

/**
 * KFL-368: delete an association row only. Never mutates the Resource.
 * Returns 204 via the router; the controller raises a uniform 404 when the
 * link is missing, cross-org, or its target is no longer viewable.
 */
export const deleteProjectResourceLinkEffect = Effect.fn(
  "project.deleteResourceLink",
)(function* (input: DeleteProjectResourceLinkInput): Effect.Effect<void, ProjectResourceLinkNotFoundError> {
  yield* assertProjectPrivilegeEffect(
    input.organizationId,
    input.projectId,
    input.userId,
    "edit",
  );

  const found = yield* findLinkEffect({
    organizationId: input.organizationId,
    projectId: input.projectId,
    linkId: input.linkId,
  });
  if (!found) {
    return;
  }

  const canView = yield* Effect.promise(() =>
    requireResourcePrivilege({
      organizationId: input.organizationId,
      resourceType: found.resourceType,
      resourceId: found.resourceId,
      userId: input.userId,
      required: "view",
    }),
  );
  if (!canView) {
    return yield* new ProjectResourceLinkNotFoundError({
      message: "Resource link not found",
    });
  }

  const database = yield* Database;
  yield* database.query((db) =>
    db.delete(found.table).where(eq(found.table.id, input.linkId)),
  );

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.updated", {
        organizationId: input.organizationId,
        projectId: input.projectId,
      }),
    ),
  );
});

type FoundLink = {
  table:
    | typeof projectBoardTable
    | typeof projectRepoTable
    | typeof projectTableLinkTable;
  resourceType: ProjectResourceType;
  resourceId: string;
};

const findLinkEffect = Effect.fn("project.findResourceLink")(function* (scope: {
  organizationId: string;
  projectId: string;
  linkId: string;
}): Effect.Effect<FoundLink | null, never> {
  const database = yield* Database;
  const [boardLink] = yield* database.query((db) =>
    db
      .select({ boardId: projectBoardTable.boardId })
      .from(projectBoardTable)
      .where(
        and(
          eq(projectBoardTable.id, scope.linkId),
          eq(projectBoardTable.projectId, scope.projectId),
          eq(projectBoardTable.organizationId, scope.organizationId),
        ),
      )
      .limit(1),
  );
  if (boardLink) {
    return {
      table: projectBoardTable,
      resourceType: "board",
      resourceId: boardLink.boardId,
    };
  }

  const [repoLink] = yield* database.query((db) =>
    db
      .select({ repoId: projectRepoTable.repoId })
      .from(projectRepoTable)
      .where(
        and(
          eq(projectRepoTable.id, scope.linkId),
          eq(projectRepoTable.projectId, scope.projectId),
          eq(projectRepoTable.organizationId, scope.organizationId),
        ),
      )
      .limit(1),
  );
  if (repoLink) {
    return {
      table: projectRepoTable,
      resourceType: "repo",
      resourceId: repoLink.repoId,
    };
  }

  const [tableLink] = yield* database.query((db) =>
    db
      .select({ tableId: projectTableLinkTable.tableId })
      .from(projectTableLinkTable)
      .where(
        and(
          eq(projectTableLinkTable.id, scope.linkId),
          eq(projectTableLinkTable.projectId, scope.projectId),
          eq(projectTableLinkTable.organizationId, scope.organizationId),
        ),
      )
      .limit(1),
  );
  if (tableLink) {
    return {
      table: projectTableLinkTable,
      resourceType: "table",
      resourceId: tableLink.tableId,
    };
  }

  return null;
});

/** Promise boundary (same signature as before the migration). */
const deleteProjectResourceLink = (input: DeleteProjectResourceLinkInput) =>
  Effect.runPromise(deleteProjectResourceLinkEffect(input));

export default deleteProjectResourceLink;
