import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { projectSlugAliasTable } from "../../database/schema";
import { projectInitiative } from "../../initiative/projection";
import { getResourcePrivilege, privilegeAllows } from "../../resource-access";
import {
  findProjectByIdEffect,
  findProjectBySlugEffect,
} from "../project-projection";
import { ProjectNotFoundError } from "../errors";

/**
 * Server-owned Project slug resolver: canonical match first (case-
 * insensitive), then alias join. Missing/cross-org/inaccessible slugs return
 * the IDENTICAL 404 so a caller cannot distinguish "does not exist" from
 * "exists but you cannot see it".
 */
export const resolveProjectEffect = Effect.fn("project.resolve")(function* (
  organizationId: string,
  slug: string,
  userId: string,
) {
  const normalized = slug.toLowerCase();

  let project = yield* findProjectBySlugEffect(
    organizationId,
    normalized,
    userId,
  );
  let usedSlugAlias = false;

  if (!project) {
    const database = yield* Database;
    const [alias] = yield* database.query((db) =>
      db
        .select({ projectId: projectSlugAliasTable.projectId })
        .from(projectSlugAliasTable)
        .where(
          and(
            eq(projectSlugAliasTable.organizationId, organizationId),
            sql`lower(${projectSlugAliasTable.slug}) = ${normalized}`,
          ),
        )
        .limit(1),
    );
    if (alias) {
      project = yield* findProjectByIdEffect(
        organizationId,
        alias.projectId,
        userId,
      );
      usedSlugAlias = true;
    }
  }

  if (!project) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }

  const privilege = yield* Effect.promise(() =>
    getResourcePrivilege({
      organizationId,
      resourceType: "project",
      resourceId: project.id,
      userId,
    }),
  );
  if (!privilegeAllows(privilege, "view")) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }

  return {
    ...project,
    // the page decides who may write, and where the project sits, from this one record
    viewerPrivilege: privilege,
    initiative: yield* Effect.promise(() =>
      projectInitiative(organizationId, project.id, userId),
    ),
    usedSlugAlias,
  };
});

/** Promise boundary (same signature as before the migration). */
const resolveProject = (
  organizationId: string,
  slug: string,
  userId: string,
) => Effect.runPromise(resolveProjectEffect(organizationId, slug, userId));

export default resolveProject;
