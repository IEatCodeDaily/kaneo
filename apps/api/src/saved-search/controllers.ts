import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import type { Context } from "../context";
import {
  organizationMemberTable,
  savedSearchTable,
  teamMemberTable,
  teamTable,
  userTable,
} from "../database/schema";
import { Database } from "../database/service";
import { HTTPException } from "../http-exception";
import { hasOrganizationPermission } from "../utils/require-organization-permission";

/**
 * KFL-445 saved searches. A saved search stores query TEXT only; it always
 * runs with the reader's own access. Visibility: `me` only its creator (not
 * even an admin), `team` the members of that team plus admins,
 * `organization` every member. Changes: the creator, or an admin for shared
 * (team/organization) rows. A viewer who cannot change gets 403; someone
 * who cannot see gets 404.
 */

export type SavedSearchScope = "me" | "team" | "organization";

export type SavedSearchItem = {
  id: string;
  name: string;
  query: string;
  scope: SavedSearchScope;
  teamId: string | null;
  createdBy: { id: string; name: string } | null;
  canEdit: boolean;
};

type SavedSearchRow = typeof savedSearchTable.$inferSelect;

const ADMIN_PERMISSION = { organization: ["manage_settings"] };

const notFound = () =>
  new HTTPException(404, { message: "Saved search not found" });

function canSee(
  row: SavedSearchRow,
  userId: string,
  admin: boolean,
  teamIds: ReadonlySet<string>,
) {
  if (row.scope === "organization") return true;
  if (row.scope === "me") return row.createdBy === userId;
  return admin || (row.teamId !== null && teamIds.has(row.teamId));
}

function canEditRow(row: SavedSearchRow, userId: string, admin: boolean) {
  return row.createdBy === userId || (admin && row.scope !== "me");
}

function toItem(
  row: SavedSearchRow,
  creatorName: string | null,
  userId: string,
  admin: boolean,
): SavedSearchItem {
  return {
    id: row.id,
    name: row.name,
    query: row.query,
    scope: row.scope,
    teamId: row.teamId,
    createdBy: row.createdBy
      ? { id: row.createdBy, name: creatorName ?? "" }
      : null,
    canEdit: canEditRow(row, userId, admin),
  };
}

const teamIdsOfEffect = (userId: string, organizationId: string) =>
  Effect.gen(function* () {
    const database = yield* Database;
    const rows = yield* database.query((db) =>
      db
        .select({ teamId: teamMemberTable.teamId })
        .from(teamMemberTable)
        .innerJoin(teamTable, eq(teamMemberTable.teamId, teamTable.id))
        .where(
          and(
            eq(teamMemberTable.userId, userId),
            eq(teamTable.organizationId, organizationId),
          ),
        ),
    );
    return new Set(rows.map((row) => row.teamId));
  });

/* Sharing with a team: the team must belong to the organization, and the
   caller must belong to the team unless they are an admin. */
const assertShareableTeamEffect = Effect.fn("savedSearch.shareableTeam")(
  function* (
    organizationId: string,
    teamId: string,
    userId: string,
    admin: boolean,
  ) {
    const database = yield* Database;
    const [team] = yield* database.query((db) =>
      db
        .select({ id: teamTable.id })
        .from(teamTable)
        .where(
          and(
            eq(teamTable.id, teamId),
            eq(teamTable.organizationId, organizationId),
          ),
        )
        .limit(1),
    );
    if (!team) {
      throw new HTTPException(400, { message: "Team not found" });
    }
    if (!admin) {
      const [membership] = yield* database.query((db) =>
        db
          .select({ id: teamMemberTable.id })
          .from(teamMemberTable)
          .where(
            and(
              eq(teamMemberTable.teamId, teamId),
              eq(teamMemberTable.userId, userId),
            ),
          )
          .limit(1),
      );
      if (!membership) {
        throw new HTTPException(403, {
          message: "You can only share with a team you belong to",
        });
      }
    }
  },
);

/* Resolves a row by id for update/delete: the caller must be a member of
   the row's organization and able to SEE the row, otherwise 404 (no leak).
   Sets organizationId on the context so the admin check has its org. */
const resolveSavedSearchEffect = Effect.fn("savedSearch.resolve")(function* (
  id: string,
  userId: string,
  context: Context,
) {
  const database = yield* Database;
  const [row] = yield* database.query((db) =>
    db
      .select({ search: savedSearchTable, creatorName: userTable.name })
      .from(savedSearchTable)
      .leftJoin(userTable, eq(savedSearchTable.createdBy, userTable.id))
      .where(eq(savedSearchTable.id, id))
      .limit(1),
  );
  if (!row) throw notFound();
  context.set("organizationId", row.search.organizationId);
  const [membership] = yield* database.query((db) =>
    db
      .select({ id: organizationMemberTable.id })
      .from(organizationMemberTable)
      .where(
        and(
          eq(organizationMemberTable.organizationId, row.search.organizationId),
          eq(organizationMemberTable.userId, userId),
        ),
      )
      .limit(1),
  );
  if (!membership) throw notFound();
  const admin = yield* Effect.promise(() =>
    hasOrganizationPermission(context, ADMIN_PERMISSION),
  );
  const teamIds = yield* teamIdsOfEffect(userId, row.search.organizationId);
  if (!canSee(row.search, userId, admin, teamIds)) throw notFound();
  return { row, admin };
});

export const listSavedSearchesEffect = Effect.fn("savedSearch.list")(function* (
  organizationId: string,
  userId: string,
  context: Context,
) {
  const database = yield* Database;
  const rows = yield* database.query((db) =>
    db
      .select({ search: savedSearchTable, creatorName: userTable.name })
      .from(savedSearchTable)
      .leftJoin(userTable, eq(savedSearchTable.createdBy, userTable.id))
      .where(eq(savedSearchTable.organizationId, organizationId))
      .orderBy(savedSearchTable.createdAt, savedSearchTable.id),
  );
  const admin = yield* Effect.promise(() =>
    hasOrganizationPermission(context, ADMIN_PERMISSION),
  );
  const teamIds = yield* teamIdsOfEffect(userId, organizationId);
  const searches = rows
    .filter((row) => canSee(row.search, userId, admin, teamIds))
    .map((row) => toItem(row.search, row.creatorName, userId, admin));
  return { searches };
});

export const createSavedSearchEffect = Effect.fn("savedSearch.create")(
  function* (
    input: {
      organizationId: string;
      userId: string;
      name: string;
      query: string;
      scope: SavedSearchScope;
      teamId?: string | undefined;
    },
    context: Context,
  ) {
    const database = yield* Database;
    const admin = yield* Effect.promise(() =>
      hasOrganizationPermission(context, ADMIN_PERMISSION),
    );
    if (input.scope === "team") {
      if (!input.teamId) {
        throw new HTTPException(400, {
          message: "teamId is required for team scope",
        });
      }
      yield* assertShareableTeamEffect(
        input.organizationId,
        input.teamId,
        input.userId,
        admin,
      );
    } else if (input.teamId) {
      throw new HTTPException(400, {
        message: "teamId is only allowed for team scope",
      });
    }
    const [created] = yield* database.query((db) =>
      db
        .insert(savedSearchTable)
        .values({
          organizationId: input.organizationId,
          teamId: input.scope === "team" ? (input.teamId ?? null) : null,
          createdBy: input.userId,
          name: input.name,
          query: input.query,
          scope: input.scope,
        })
        .returning(),
    );
    if (!created) {
      throw new HTTPException(500, { message: "Failed to save search" });
    }
    const [creator] = yield* database.query((db) =>
      db
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, input.userId))
        .limit(1),
    );
    return toItem(created, creator?.name ?? null, input.userId, admin);
  },
);

export const updateSavedSearchEffect = Effect.fn("savedSearch.update")(
  function* (
    id: string,
    userId: string,
    input: {
      name?: string | undefined;
      query?: string | undefined;
      scope?: SavedSearchScope | undefined;
      teamId?: string | undefined;
    },
    context: Context,
  ) {
    const database = yield* Database;
    const { row, admin } = yield* resolveSavedSearchEffect(id, userId, context);
    if (!canEditRow(row.search, userId, admin)) {
      throw new HTTPException(403, {
        message: "You cannot change this saved search",
      });
    }
    const scope = input.scope ?? row.search.scope;
    const teamId =
      scope === "team" ? (input.teamId ?? row.search.teamId) : null;
    if (scope === "team") {
      if (!teamId) {
        throw new HTTPException(400, {
          message: "teamId is required for team scope",
        });
      }
      if (teamId !== row.search.teamId || row.search.scope !== "team") {
        yield* assertShareableTeamEffect(
          row.search.organizationId,
          teamId,
          userId,
          admin,
        );
      }
    } else if (input.teamId) {
      throw new HTTPException(400, {
        message: "teamId is only allowed for team scope",
      });
    }
    const [updated] = yield* database.query((db) =>
      db
        .update(savedSearchTable)
        .set({
          name: input.name ?? row.search.name,
          query: input.query ?? row.search.query,
          scope,
          teamId,
          updatedAt: new Date(),
        })
        .where(eq(savedSearchTable.id, id))
        .returning(),
    );
    if (!updated) throw notFound();
    return toItem(updated, row.creatorName, userId, admin);
  },
);

export const deleteSavedSearchEffect = Effect.fn("savedSearch.delete")(
  function* (id: string, userId: string, context: Context) {
    const database = yield* Database;
    const { row, admin } = yield* resolveSavedSearchEffect(id, userId, context);
    if (!canEditRow(row.search, userId, admin)) {
      throw new HTTPException(403, {
        message: "You cannot delete this saved search",
      });
    }
    yield* database.query((db) =>
      db.delete(savedSearchTable).where(eq(savedSearchTable.id, id)),
    );
    return { success: true };
  },
);
