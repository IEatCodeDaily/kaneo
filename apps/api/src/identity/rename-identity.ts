import { and, eq, ne, sql } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardKeyAliasTable,
  boardTable,
  organizationSlugAliasTable,
  organizationTable,
  projectSlugAliasTable,
  projectTable,
} from "../database/schema";
import { Database } from "../database/service";
import {
  IdentityConflictError,
  IdentityNotFoundError,
  IdentityValidationError,
} from "./errors";
import {
  normalizeBoardKey,
  normalizeOrganizationSlug,
  normalizeProjectSlug,
} from "./identity";

const ORGANIZATION_SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const BOARD_KEY = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/;
const PROJECT_SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export const renameOrganizationSlugEffect = Effect.fn(
  "identity.renameOrganizationSlug",
)(function* (organizationId: string, requestedSlug: string) {
  const slug = normalizeOrganizationSlug(requestedSlug);
  if (slug.length < 2 || slug.length > 63 || !ORGANIZATION_SLUG.test(slug)) {
    return yield* new IdentityValidationError({
      message: "Invalid organization slug",
    });
  }
  const database = yield* Database;

  // Result flags, not throws: a typed error raised inside the drizzle
  // transaction callback would abort the tx and resurface as a DatabaseError.
  let missing = false;
  let conflict = false;
  let unchanged: { id: string; slug: string } | null = null;

  const updated = yield* database.query((tx) =>
    tx.transaction(async () => {
      const [organization] = await tx
        .select({ id: organizationTable.id, slug: organizationTable.slug })
        .from(organizationTable)
        .where(eq(organizationTable.id, organizationId))
        .for("update")
        .limit(1);
      if (!organization) {
        missing = true;
        return null;
      }
      if (normalizeOrganizationSlug(organization.slug) === slug) {
        unchanged = organization;
        return null;
      }

      const [currentOwner] = await tx
        .select({ id: organizationTable.id })
        .from(organizationTable)
        .where(
          and(
            sql`lower(${organizationTable.slug}) = ${slug}`,
            ne(organizationTable.id, organizationId),
          ),
        )
        .limit(1);
      const [aliasOwner] = await tx
        .select({ organizationId: organizationSlugAliasTable.organizationId })
        .from(organizationSlugAliasTable)
        .where(sql`lower(${organizationSlugAliasTable.slug}) = ${slug}`)
        .limit(1);
      if (
        currentOwner ||
        (aliasOwner && aliasOwner.organizationId !== organizationId)
      ) {
        conflict = true;
        return null;
      }

      await tx
        .insert(organizationSlugAliasTable)
        .values({ organizationId, slug: organization.slug })
        .onConflictDoNothing();
      await tx
        .delete(organizationSlugAliasTable)
        .where(
          and(
            eq(organizationSlugAliasTable.organizationId, organizationId),
            sql`lower(${organizationSlugAliasTable.slug}) = ${slug}`,
          ),
        );
      const [renamed] = await tx
        .update(organizationTable)
        .set({ slug })
        .where(eq(organizationTable.id, organizationId))
        .returning({ id: organizationTable.id, slug: organizationTable.slug });
      return renamed;
    }),
  );

  if (missing) {
    return yield* new IdentityNotFoundError({
      message: "Organization not found",
    });
  }
  if (conflict) {
    return yield* new IdentityConflictError({
      message: "Organization slug is already reserved",
    });
  }
  if (unchanged) return unchanged;
  return updated;
});

/** Promise boundary (same signature as before the migration). */
export const renameOrganizationSlug = (
  organizationId: string,
  requestedSlug: string,
) =>
  Effect.runPromise(
    renameOrganizationSlugEffect(organizationId, requestedSlug),
  );

export const renameBoardKeyEffect = Effect.fn("identity.renameBoardKey")(
  function* (boardId: string, organizationId: string, requestedKey: string) {
    const key = normalizeBoardKey(requestedKey);
    if (key.length < 2 || key.length > 20 || !BOARD_KEY.test(key)) {
      return yield* new IdentityValidationError({
        message: "Invalid board key",
      });
    }
    const database = yield* Database;

    let missing = false;
    let conflict = false;
    let unchanged: { id: string; key: string } | null = null;

    const updated = yield* database.query((tx) =>
      tx.transaction(async () => {
        const [board] = await tx
          .select({ id: boardTable.id, slug: boardTable.slug })
          .from(boardTable)
          .where(
            and(
              eq(boardTable.id, boardId),
              eq(boardTable.organizationId, organizationId),
            ),
          )
          .for("update")
          .limit(1);
        if (!board) {
          missing = true;
          return null;
        }
        if (normalizeBoardKey(board.slug) === key) {
          unchanged = { id: board.id, key };
          return null;
        }

        const normalized = key.toLowerCase();
        const [currentOwner] = await tx
          .select({ id: boardTable.id })
          .from(boardTable)
          .where(
            and(
              eq(boardTable.organizationId, organizationId),
              sql`lower(${boardTable.slug}) = ${normalized}`,
              ne(boardTable.id, boardId),
            ),
          )
          .limit(1);
        const [aliasOwner] = await tx
          .select({ boardId: boardKeyAliasTable.boardId })
          .from(boardKeyAliasTable)
          .where(
            and(
              eq(boardKeyAliasTable.organizationId, organizationId),
              sql`lower(${boardKeyAliasTable.key}) = ${normalized}`,
            ),
          )
          .limit(1);
        if (currentOwner || (aliasOwner && aliasOwner.boardId !== boardId)) {
          conflict = true;
          return null;
        }

        await tx
          .insert(boardKeyAliasTable)
          .values({ organizationId, boardId, key: board.slug })
          .onConflictDoNothing();
        await tx
          .delete(boardKeyAliasTable)
          .where(
            and(
              eq(boardKeyAliasTable.boardId, boardId),
              sql`lower(${boardKeyAliasTable.key}) = ${normalized}`,
            ),
          );
        const [renamed] = await tx
          .update(boardTable)
          .set({ slug: key })
          .where(eq(boardTable.id, boardId))
          .returning({ id: boardTable.id, key: boardTable.slug });
        return renamed;
      }),
    );

    if (missing) {
      return yield* new IdentityNotFoundError({ message: "Board not found" });
    }
    if (conflict) {
      return yield* new IdentityConflictError({
        message: "Board key is already reserved",
      });
    }
    if (unchanged) return unchanged;
    return updated;
  },
);

/** Promise boundary (same signature as before the migration). */
export const renameBoardKey = (
  boardId: string,
  organizationId: string,
  requestedKey: string,
) =>
  Effect.runPromise(
    renameBoardKeyEffect(boardId, organizationId, requestedKey),
  );

export const renameProjectSlugEffect = Effect.fn("identity.renameProjectSlug")(
  function* (projectId: string, organizationId: string, requestedSlug: string) {
    const slug = normalizeProjectSlug(requestedSlug);
    if (slug.length < 2 || slug.length > 63 || !PROJECT_SLUG.test(slug)) {
      return yield* new IdentityValidationError({
        message: "Invalid project slug",
      });
    }
    const database = yield* Database;

    let missing = false;
    let conflict = false;
    let unchanged: { id: string; slug: string } | null = null;

    const updated = yield* database.query((tx) =>
      tx.transaction(async () => {
        const [project] = await tx
          .select({ id: projectTable.id, slug: projectTable.slug })
          .from(projectTable)
          .where(
            and(
              eq(projectTable.id, projectId),
              eq(projectTable.organizationId, organizationId),
            ),
          )
          .for("update")
          .limit(1);
        if (!project) {
          missing = true;
          return null;
        }
        if (normalizeProjectSlug(project.slug) === slug) {
          unchanged = { id: project.id, slug };
          return null;
        }

        const [currentOwner] = await tx
          .select({ id: projectTable.id })
          .from(projectTable)
          .where(
            and(
              eq(projectTable.organizationId, organizationId),
              sql`lower(${projectTable.slug}) = ${slug}`,
              ne(projectTable.id, projectId),
            ),
          )
          .limit(1);
        const [aliasOwner] = await tx
          .select({ projectId: projectSlugAliasTable.projectId })
          .from(projectSlugAliasTable)
          .where(
            and(
              eq(projectSlugAliasTable.organizationId, organizationId),
              sql`lower(${projectSlugAliasTable.slug}) = ${slug}`,
            ),
          )
          .limit(1);
        if (
          currentOwner ||
          (aliasOwner && aliasOwner.projectId !== projectId)
        ) {
          conflict = true;
          return null;
        }

        await tx
          .insert(projectSlugAliasTable)
          .values({ organizationId, projectId, slug: project.slug })
          .onConflictDoNothing();
        await tx
          .delete(projectSlugAliasTable)
          .where(
            and(
              eq(projectSlugAliasTable.projectId, projectId),
              sql`lower(${projectSlugAliasTable.slug}) = ${slug}`,
            ),
          );
        const [renamed] = await tx
          .update(projectTable)
          .set({ slug })
          .where(eq(projectTable.id, projectId))
          .returning({ id: projectTable.id, slug: projectTable.slug });
        return renamed;
      }),
    );

    if (missing) {
      return yield* new IdentityNotFoundError({ message: "Project not found" });
    }
    if (conflict) {
      return yield* new IdentityConflictError({
        message: "Project slug is already reserved",
      });
    }
    if (unchanged) return unchanged;
    return updated;
  },
);

/** Promise boundary (same signature as before the migration). */
export const renameProjectSlug = (
  projectId: string,
  organizationId: string,
  requestedSlug: string,
) =>
  Effect.runPromise(
    renameProjectSlugEffect(projectId, organizationId, requestedSlug),
  );
