import { and, eq, inArray, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { schema } from "../database";
import { Database } from "../database/service";
import { getEffectiveTeamIdsForUser } from "../team/effective-membership";
import { TeamNotFoundError } from "../team/errors";

/*
  KFL-444 "Customize Home": saved sidebar layouts. The server only stores and
  guards the blobs — the meaning of each key lives in the web app, which
  merges a saved layout over its own default list (so a page added later
  still shows up for people with a saved layout). These key sets exist so the
  API can reject garbage and keep scopes separate: a personal layout never
  holds team-page keys and vice versa.
*/

/** Home sidebar items a person can reorder/hide (NavMain + NavWork). */
export const USER_NAV_KEYS = [
  "inbox",
  "myTasks",
  "recent",
  "overview",
  "initiatives",
  "projects",
  "digest",
] as const;

/** Pages under one team (NavTeams). */
export const TEAM_NAV_KEYS = [
  "tickets",
  "projects",
  "boards",
  "repos",
] as const;

export type NavLayoutItem = { key: string; hidden: boolean };

export type NavLayouts = {
  me: NavLayoutItem[] | null;
  teams: Record<string, NavLayoutItem[]>;
};

/** The caller's own layout plus the layouts of the teams they belong to. */
export const getNavLayoutsEffect = Effect.fn("navLayout.get")(function* (
  userId: string,
  organizationId: string,
) {
  const database = yield* Database;
  const [mine] = yield* database.query((db) =>
    db
      .select({ items: schema.navLayoutTable.items })
      .from(schema.navLayoutTable)
      .where(
        and(
          eq(schema.navLayoutTable.organizationId, organizationId),
          eq(schema.navLayoutTable.userId, userId),
          isNull(schema.navLayoutTable.teamId),
        ),
      )
      .limit(1),
  );
  // Transitive membership: a sub-team member sees the parent team's layout.
  const effectiveIds = yield* Effect.promise(() =>
    getEffectiveTeamIdsForUser(userId),
  );
  const teams: NavLayouts["teams"] = {};
  if (effectiveIds.length) {
    const rows = yield* database.query((db) =>
      db
        .select({
          teamId: schema.navLayoutTable.teamId,
          items: schema.navLayoutTable.items,
        })
        .from(schema.navLayoutTable)
        .where(
          and(
            eq(schema.navLayoutTable.organizationId, organizationId),
            isNull(schema.navLayoutTable.userId),
            inArray(schema.navLayoutTable.teamId, effectiveIds),
          ),
        ),
    );
    for (const row of rows) {
      if (row.teamId) teams[row.teamId] = row.items;
    }
  }
  return { me: mine?.items ?? null, teams } satisfies NavLayouts;
});

/** Upsert (items) or delete (null → back to the default) one row. */
const writeLayout = Effect.fn("navLayout.write")(function* (
  scope: { userId: string } | { teamId: string },
  organizationId: string,
  items: NavLayoutItem[] | null,
) {
  const database = yield* Database;
  const where =
    "userId" in scope
      ? and(
          eq(schema.navLayoutTable.organizationId, organizationId),
          eq(schema.navLayoutTable.userId, scope.userId),
          isNull(schema.navLayoutTable.teamId),
        )
      : and(
          eq(schema.navLayoutTable.organizationId, organizationId),
          eq(schema.navLayoutTable.teamId, scope.teamId),
          isNull(schema.navLayoutTable.userId),
        );
  if (items === null) {
    yield* database.query((db) =>
      db.delete(schema.navLayoutTable).where(where),
    );
    return null;
  }
  const conflictTarget =
    "userId" in scope
      ? {
          target: [
            schema.navLayoutTable.organizationId,
            schema.navLayoutTable.userId,
          ],
          targetWhere: isNull(schema.navLayoutTable.teamId),
        }
      : {
          target: [
            schema.navLayoutTable.organizationId,
            schema.navLayoutTable.teamId,
          ],
          targetWhere: isNull(schema.navLayoutTable.userId),
        };
  const [row] = yield* database.query((db) =>
    db
      .insert(schema.navLayoutTable)
      .values({ organizationId, ...scope, items })
      .onConflictDoUpdate({
        ...conflictTarget,
        set: { items, updatedAt: new Date() },
      })
      .returning({ items: schema.navLayoutTable.items }),
  );
  return row?.items ?? items;
});

export const saveUserNavLayoutEffect = Effect.fn("navLayout.saveUser")(
  function* (
    userId: string,
    organizationId: string,
    items: NavLayoutItem[] | null,
  ) {
    return yield* writeLayout({ userId }, organizationId, items);
  },
);

/** Admins only (route permission); the team must belong to the organization. */
export const saveTeamNavLayoutEffect = Effect.fn("navLayout.saveTeam")(
  function* (
    teamId: string,
    organizationId: string,
    items: NavLayoutItem[] | null,
  ) {
    const database = yield* Database;
    const [team] = yield* database.query((db) =>
      db
        .select({ id: schema.teamTable.id })
        .from(schema.teamTable)
        .where(
          and(
            eq(schema.teamTable.id, teamId),
            eq(schema.teamTable.organizationId, organizationId),
          ),
        )
        .limit(1),
    );
    if (!team) {
      return yield* new TeamNotFoundError({ message: "Team not found" });
    }
    return yield* writeLayout({ teamId }, organizationId, items);
  },
);
