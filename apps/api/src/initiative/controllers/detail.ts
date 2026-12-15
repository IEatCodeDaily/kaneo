import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { initiativeSlugTable, projectTable } from "../../database/schema";
import { Database } from "../../database/service";
import { requireResourcePrivilege } from "../../resource-access";
import {
  InitiativeNotFoundError,
  InitiativeResourceNotFoundError,
} from "../errors";
import {
  initiativeResourcesEffect,
  initiativeSummariesEffect,
  initiativeUpdatesEffect,
  projectUpdatesOnEffect,
} from "../projection";
import { guardEffect } from "./guard";

export const detailEffect = Effect.fn("initiative.detail")(function* (
  organizationId: string,
  userId: string,
  id: string,
) {
  const { privilege } = yield* guardEffect(organizationId, userId, id, "view");
  const [[summary], own, resources] = yield* Effect.all(
    [
      initiativeSummariesEffect(organizationId, userId, true, id),
      initiativeUpdatesEffect([id]),
      initiativeResourcesEffect(organizationId, userId, id),
    ],
    { concurrency: "unbounded" },
  );
  if (!summary) {
    return yield* new InitiativeNotFoundError({
      message: "Initiative not found",
    });
  }
  // one stream for the page: the initiative's own updates and those of the projects it
  // holds, newest first, each saying what it is on. `summary.projects` holds only
  // projects the requester may see, so a hidden project's updates never reach the stream.
  const onProjects = yield* projectUpdatesOnEffect(summary.projects);
  const updates = [
    ...own.map((row) => ({
      id: row.id,
      kind: "initiative" as const,
      resourceId: row.initiativeId,
      name: summary.name,
      slug: summary.slug,
      content: row.content,
      health: row.health,
      createdAt: row.createdAt,
      authorName: row.authorName,
    })),
    ...onProjects,
  ].sort(
    (a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id),
  );
  return {
    ...summary,
    updates,
    resources,
    viewerPrivilege: privilege,
  };
});

/** Promise boundary (same signature as before the migration). */
export const detail = (organizationId: string, userId: string, id: string) =>
  Effect.runPromise(detailEffect(organizationId, userId, id));

export const resolveSlugEffect = Effect.fn("initiative.resolveSlug")(function* (
  organizationId: string,
  userId: string,
  slug: string,
) {
  const database = yield* Database;
  const [alias] = yield* database.query((db) =>
    db
      .select({ id: initiativeSlugTable.initiativeId })
      .from(initiativeSlugTable)
      .where(
        and(
          eq(initiativeSlugTable.organizationId, organizationId),
          eq(initiativeSlugTable.slug, slug.toLowerCase()),
        ),
      ),
  );
  if (!alias) {
    return yield* new InitiativeNotFoundError({
      message: "Initiative not found",
    });
  }
  return yield* detailEffect(organizationId, userId, alias.id);
});

/** Promise boundary (same signature as before the migration). */
export const resolveSlug = (
  organizationId: string,
  userId: string,
  slug: string,
) => Effect.runPromise(resolveSlugEffect(organizationId, userId, slug));

export const projectForLinkEffect = Effect.fn("initiative.projectForLink")(
  function* (organizationId: string, userId: string, projectId: string) {
    const database = yield* Database;
    const [row] = yield* database.query((db) =>
      db
        .select({ id: projectTable.id, archivedAt: projectTable.archivedAt })
        .from(projectTable)
        .where(
          and(
            eq(projectTable.organizationId, organizationId),
            eq(projectTable.id, projectId),
          ),
        ),
    );
    const privileged = yield* Effect.promise(() =>
      requireResourcePrivilege({
        organizationId,
        userId,
        resourceType: "project",
        resourceId: projectId,
        required: "edit",
      }),
    );
    if (!row || !privileged) {
      return yield* new InitiativeResourceNotFoundError({
        message: "Project not found",
      });
    }
    return row;
  },
);

/** Promise boundary (same signature as before the migration). */
export const projectForLink = (
  organizationId: string,
  userId: string,
  projectId: string,
) => Effect.runPromise(projectForLinkEffect(organizationId, userId, projectId));
