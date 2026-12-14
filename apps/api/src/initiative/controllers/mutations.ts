import { and, asc, eq, isNull, notExists } from "drizzle-orm";
import { Effect } from "effect";
import {
  initiativeProjectTable,
  initiativeResourceTable,
  initiativeSlugTable,
  initiativeTable,
  initiativeUpdateTable,
  projectTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import {
  findResourceByType,
  isUniqueViolation,
} from "../../project/controllers/resources/shared";
import {
  getResourcePrivileges,
  privilegeAllows,
  requireResourcePrivilege,
} from "../../resource-access";
import { areTablesEnabledEffectExport as areTablesEnabledEffect } from "../../data-table/require-tables-enabled";
import { areReposEnabledEffect } from "../../repo/require-repos-enabled";
import { slugifyResourceName } from "../../utils/slug";
import {
  InitiativeConflictError,
  InitiativeResourceNotFoundError,
} from "../errors";
import {
  initiativeResourcesEffect,
  resourceColumns,
} from "../projection";
import { validateProjectLeadsEffect } from "../../project/validate-project-leads";
import { projectForLink, projectForLinkEffect } from "./detail";
import { guardEffect } from "./guard";

const changed = (organizationId: string) =>
  publishEvent("initiative.changed", { organizationId });

const publishChanged = Effect.fn("initiative.publishChanged")(function* (
  organizationId: string,
) {
  yield* Effect.promise(() => Promise.resolve(changed(organizationId)));
});

type InitiativeRow = typeof initiativeTable.$inferSelect;

export const createInitiativeEffect = Effect.fn("initiative.create")(
  function* ({
    organizationId,
    userId,
    body,
    requested,
  }: {
    organizationId: string;
    userId: string;
    body: Omit<Record<string, unknown>, "organizationId" | "slug"> & {
      ownerId: string;
    };
    requested?: string;
  }) {
    const database = yield* Database;
    yield* validateProjectLeadsEffect({
      organizationId,
      leadUserId: body.ownerId,
      leadTeamId: (body.leadTeamId as string | null | undefined) ?? null,
    });
    const base =
      slugifyResourceName(String(body.name)).slice(0, 59).replace(/-+$/, "") ||
      "initiative";
    for (let i = 0; i < 50; i++) {
      const canonical = requested ?? (i === 0 ? base : `${base}-${i + 1}`);
      // A unique-violation aborts the transaction and rides out as a
      // DatabaseError; only a slug clash is retryable here, everything else
      // fails the program (500 through the bridge, as before).
      const attempt = yield* database.query((db) =>
        db.transaction(async (tx): Promise<InitiativeRow | null> => {
          let created: InitiativeRow;
          try {
            const [row] = await tx
              .insert(initiativeTable)
              .values({
                ...body,
                slug: canonical,
                organizationId,
                createdBy: userId,
              } as typeof initiativeTable.$inferInsert)
              .returning();
            created = row as InitiativeRow;
          } catch (error) {
            // A unique-violation aborts the transaction; only a slug clash is
            // retryable (null), everything else rides out as a DatabaseError
            // (500 through the bridge, as before).
            if (isUniqueViolation(error)) return null;
            throw error;
          }
          await tx.insert(initiativeSlugTable).values({
            organizationId,
            slug: canonical,
            initiativeId: created.id,
          });
          return created;
        }),
      );
      if (attempt) {
        yield* publishChanged(organizationId);
        return attempt;
      }
      if (requested) break;
    }
    return yield* new InitiativeConflictError({
      message: "Initiative slug is already in use",
    });
  },
);

/** Promise boundary (same signature as before the migration). */
export const createInitiative = (input: {
  organizationId: string;
  userId: string;
  body: Omit<Record<string, unknown>, "organizationId" | "slug"> & {
    ownerId: string;
  };
  requested?: string;
}) => Effect.runPromise(createInitiativeEffect(input));

export const updateInitiativeEffect = Effect.fn("initiative.update")(
  function* ({
    organizationId,
    userId,
    id,
    archived,
    body,
  }: {
    organizationId: string;
    userId: string;
    id: string;
    archived: boolean | undefined;
    body: Record<string, unknown>;
  }) {
    const database = yield* Database;
    const { row } = yield* guardEffect(
      organizationId,
      userId,
      id,
      archived === undefined ? "edit" : "manage",
      archived === false,
    );
    if (body.ownerId !== undefined || body.leadTeamId) {
      yield* validateProjectLeadsEffect({
        organizationId,
        leadUserId:
          (body.ownerId as string | undefined) ?? row.ownerId ?? userId,
        leadTeamId: (body.leadTeamId as string | null | undefined) ?? null,
      });
    }
    // The slug conflict must abort the write without failing the transaction
    // callback: a typed error thrown inside it would surface as a
    // DatabaseError (500) instead of the 409 callers see today.
    let slugConflict = false;
    const updated = yield* database.query((db) =>
      db.transaction(async (tx) => {
        if (body.slug !== undefined) {
          const { slug } = body as { slug: string };
          await tx
            .insert(initiativeSlugTable)
            .values({ organizationId, initiativeId: id, slug })
            .onConflictDoNothing();
          const [alias] = await tx
            .select({ id: initiativeSlugTable.initiativeId })
            .from(initiativeSlugTable)
            .where(
              and(
                eq(initiativeSlugTable.organizationId, organizationId),
                eq(initiativeSlugTable.slug, slug),
              ),
            );
          if (alias?.id !== id) {
            slugConflict = true;
            return null;
          }
        }
        const [next] = await tx
          .update(initiativeTable)
          .set({
            ...body,
            ...(archived === undefined
              ? {}
              : {
                  archivedAt: archived ? new Date() : null,
                  archivedBy: archived ? userId : null,
                }),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(initiativeTable.organizationId, organizationId),
              eq(initiativeTable.id, id),
            ),
          )
          .returning();
        return next;
      }),
    );
    if (slugConflict) {
      return yield* new InitiativeConflictError({
        message: "Initiative slug is already in use",
      });
    }
    yield* publishChanged(organizationId);
    return updated;
  },
);

/** Promise boundary (same signature as before the migration). */
export const updateInitiative = (input: {
  organizationId: string;
  userId: string;
  id: string;
  archived: boolean | undefined;
  body: Record<string, unknown>;
}) => Effect.runPromise(updateInitiativeEffect(input));

export const eligibleProjectsEffect = Effect.fn("initiative.eligibleProjects")(
  function* (organizationId: string, userId: string, id: string) {
    const database = yield* Database;
    yield* guardEffect(organizationId, userId, id, "edit");
    const projects = yield* database.query((db) =>
      db
        .select({ id: projectTable.id, name: projectTable.name })
        .from(projectTable)
        .where(
          and(
            eq(projectTable.organizationId, organizationId),
            isNull(projectTable.archivedAt),
            notExists(
              db
                .select({ id: initiativeProjectTable.projectId })
                .from(initiativeProjectTable)
                .where(eq(initiativeProjectTable.projectId, projectTable.id)),
            ),
          ),
        )
        .orderBy(asc(projectTable.name), asc(projectTable.id)),
    );
    const privileges = yield* Effect.promise(() =>
      getResourcePrivileges({
        organizationId,
        userId,
        resourceType: "project",
        resourceIds: projects.map(({ id }) => id),
      }),
    );
    return projects.filter(({ id }) =>
      privilegeAllows(privileges.get(id) ?? "none", "edit"),
    );
  },
);

/** Promise boundary (same signature as before the migration). */
export const eligibleProjects = (
  organizationId: string,
  userId: string,
  id: string,
) => Effect.runPromise(eligibleProjectsEffect(organizationId, userId, id));

export const linkProjectEffect = Effect.fn("initiative.linkProject")(
  function* ({
    organizationId,
    userId,
    initiativeId,
    projectId,
  }: {
    organizationId: string;
    userId: string;
    initiativeId: string;
    projectId: string;
  }) {
    const database = yield* Database;
    yield* guardEffect(organizationId, userId, initiativeId, "edit");
    const project = yield* projectForLinkEffect(
      organizationId,
      userId,
      projectId,
    );
    if (project.archivedAt) {
      return yield* new InitiativeConflictError({
        message: "Cannot include an archived project",
      });
    }
    yield* database.query((db) =>
      db
        .insert(initiativeProjectTable)
        .values({ organizationId, initiativeId, projectId, addedBy: userId })
        .onConflictDoNothing(),
    );
    const [link] = yield* database.query((db) =>
      db
        .select({ initiativeId: initiativeProjectTable.initiativeId })
        .from(initiativeProjectTable)
        .where(eq(initiativeProjectTable.projectId, projectId)),
    );
    if (link?.initiativeId !== initiativeId) {
      return yield* new InitiativeConflictError({
        message: "Project already belongs to an initiative",
      });
    }
    yield* publishChanged(organizationId);
    return { ok: true };
  },
);

/** Promise boundary (same signature as before the migration). */
export const linkProject = (input: {
  organizationId: string;
  userId: string;
  initiativeId: string;
  projectId: string;
}) => Effect.runPromise(linkProjectEffect(input));

export const unlinkProjectEffect = Effect.fn("initiative.unlinkProject")(
  function* ({
    organizationId,
    userId,
    initiativeId,
    projectId,
  }: {
    organizationId: string;
    userId: string;
    initiativeId: string;
    projectId: string;
  }) {
    const database = yield* Database;
    yield* guardEffect(organizationId, userId, initiativeId, "edit");
    yield* Effect.promise(() =>
      projectForLink(organizationId, userId, projectId),
    );
    yield* database.query((db) =>
      db
        .delete(initiativeProjectTable)
        .where(
          and(
            eq(initiativeProjectTable.initiativeId, initiativeId),
            eq(initiativeProjectTable.projectId, projectId),
          ),
        ),
    );
    yield* publishChanged(organizationId);
    return { ok: true };
  },
);

/** Promise boundary (same signature as before the migration). */
export const unlinkProject = (input: {
  organizationId: string;
  userId: string;
  initiativeId: string;
  projectId: string;
}) => Effect.runPromise(unlinkProjectEffect(input));

export const addInitiativeUpdateEffect = Effect.fn("initiative.addUpdate")(
  function* ({
    organizationId,
    userId,
    initiativeId,
    content,
    health,
  }: {
    organizationId: string;
    userId: string;
    initiativeId: string;
    content: string;
    health: string;
  }) {
    const database = yield* Database;
    yield* guardEffect(organizationId, userId, initiativeId, "edit");
    const [row] = yield* database.query((db) =>
      db
        .insert(initiativeUpdateTable)
        .values({
          content,
          health,
          initiativeId,
          authorId: userId,
        } as typeof initiativeUpdateTable.$inferInsert)
        .returning(),
    );
    yield* publishChanged(organizationId);
    return row;
  },
);

/** Promise boundary (same signature as before the migration). */
export const addInitiativeUpdate = (input: {
  organizationId: string;
  userId: string;
  initiativeId: string;
  content: string;
  health: string;
}) => Effect.runPromise(addInitiativeUpdateEffect(input));

export const addInitiativeResourceEffect = Effect.fn("initiative.addResource")(
  function* ({
    organizationId,
    userId,
    initiativeId,
    resourceType,
    resourceId,
    relationship,
    note,
  }: {
    organizationId: string;
    userId: string;
    initiativeId: string;
    resourceType: "board" | "repo" | "table";
    resourceId: string;
    relationship: string;
    note: string | null;
  }) {
    const database = yield* Database;
    yield* guardEffect(organizationId, userId, initiativeId, "edit");
    // The org-level resource gate is async (repo twin; table/board sync).
    const orgEnabled =
      resourceType === "repo"
        ? yield* areReposEnabledEffect(organizationId)
        : resourceType === "table"
          ? yield* areTablesEnabledEffect(organizationId)
          : true;
    const found =
      orgEnabled &&
      (yield* Effect.promise(() =>
        findResourceByType(organizationId, resourceType, resourceId),
      ));
    const privileged =
      found &&
      (yield* Effect.promise(() =>
        requireResourcePrivilege({
          organizationId,
          userId,
          resourceType,
          resourceId,
          required: "view",
        }),
      ));
    if (!privileged) {
      return yield* new InitiativeResourceNotFoundError({
        message: "Resource not found",
      });
    }
    const [row] = yield* database.query((db) =>
      db
        .insert(initiativeResourceTable)
        .values({
          initiativeId,
          [resourceColumns[resourceType]]: resourceId,
          relationship,
          note,
          createdBy: userId,
        } as typeof initiativeResourceTable.$inferInsert)
        .onConflictDoNothing()
        .returning(),
    );
    if (!row) {
      return yield* new InitiativeConflictError({
        message: "Resource is already linked",
      });
    }
    yield* publishChanged(organizationId);
    return row;
  },
);

/** Promise boundary (same signature as before the migration). */
export const addInitiativeResource = (input: {
  organizationId: string;
  userId: string;
  initiativeId: string;
  resourceType: "board" | "repo" | "table";
  resourceId: string;
  relationship: string;
  note: string | null;
}) => Effect.runPromise(addInitiativeResourceEffect(input));

export const deleteInitiativeResourceEffect = Effect.fn(
  "initiative.deleteResource",
)(function* ({
  organizationId,
  userId,
  initiativeId,
  linkId,
}: {
  organizationId: string;
  userId: string;
  initiativeId: string;
  linkId: string;
}) {
  const database = yield* Database;
  yield* guardEffect(organizationId, userId, initiativeId, "edit");
  const links = yield* initiativeResourcesEffect(
    organizationId,
    userId,
    initiativeId,
  );
  if (!links.some((r) => r.id === linkId)) {
    return yield* new InitiativeResourceNotFoundError({
      message: "Resource not found",
    });
  }
  yield* database.query((db) =>
    db
      .delete(initiativeResourceTable)
      .where(
        and(
          eq(initiativeResourceTable.initiativeId, initiativeId),
          eq(initiativeResourceTable.id, linkId),
        ),
      ),
  );
  yield* publishChanged(organizationId);
  return { ok: true };
});

/** Promise boundary (same signature as before the migration). */
export const deleteInitiativeResource = (input: {
  organizationId: string;
  userId: string;
  initiativeId: string;
  linkId: string;
}) => Effect.runPromise(deleteInitiativeResourceEffect(input));
