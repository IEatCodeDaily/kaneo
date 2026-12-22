import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { schema } from "../../database";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { deleteTeamAvatarEffect } from "../avatar";
import {
  getEffectiveTeamMembersEffect,
  wouldCreateTeamCycleEffect,
} from "../effective-membership";
import {
  TeamCycleError,
  TeamNotFoundError,
  TeamParentNotFoundError,
} from "../errors";

const findTeamInOrganizationEffect = Effect.fn("team.findInOrganization")(
  function* (teamId: string, organizationId: string) {
    const database = yield* Database;
    const [target] = yield* database.query((db) =>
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
    return target ?? null;
  },
);

export const setTeamParentEffect = Effect.fn("team.setParent")(function* (
  teamId: string,
  organizationId: string,
  parentTeamId: string | null,
) {
  const database = yield* Database;
  const target = yield* findTeamInOrganizationEffect(teamId, organizationId);
  if (!target) {
    return yield* new TeamNotFoundError({ message: "Team not found" });
  }

  if (parentTeamId !== null) {
    const parent = yield* findTeamInOrganizationEffect(
      parentTeamId,
      organizationId,
    );
    if (!parent) {
      return yield* new TeamParentNotFoundError({
        message: "Parent team not found",
      });
    }
    if (yield* wouldCreateTeamCycleEffect(teamId, parentTeamId)) {
      return yield* new TeamCycleError({
        message:
          "That parent would create a cycle: a team cannot nest under itself or one of its own sub-teams",
      });
    }
  }

  const [updated] = yield* database.query((db) =>
    db
      .update(schema.teamTable)
      .set({ parentTeamId })
      .where(eq(schema.teamTable.id, teamId))
      .returning({
        id: schema.teamTable.id,
        parentTeamId: schema.teamTable.parentTeamId,
      }),
  );
  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("resource-access.changed", { organizationId }),
    ),
  );
  return updated;
});

export const listTeamHierarchyEffect = Effect.fn("team.hierarchy")(function* (
  organizationId: string,
) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db
      .select({
        id: schema.teamTable.id,
        parentTeamId: schema.teamTable.parentTeamId,
      })
      .from(schema.teamTable)
      .where(eq(schema.teamTable.organizationId, organizationId)),
  );
});

export const getTeamEffectiveMembersEffect = Effect.fn("team.effectiveMembers")(
  function* (teamId: string, organizationId: string) {
    const target = yield* findTeamInOrganizationEffect(teamId, organizationId);
    if (!target) {
      return yield* new TeamNotFoundError({ message: "Team not found" });
    }
    return yield* getEffectiveTeamMembersEffect(teamId);
  },
);

export const deleteTeamAvatarRouteEffect = Effect.fn("team.deleteAvatarRoute")(
  function* (teamId: string) {
    const database = yield* Database;
    const [team] = yield* database.query((db) =>
      db
        .select({ image: schema.teamTable.image })
        .from(schema.teamTable)
        .where(eq(schema.teamTable.id, teamId))
        .limit(1),
    );
    const avatarId = team?.image?.split("/").pop();
    if (!avatarId) return { deleted: false };
    return yield* deleteTeamAvatarEffect(avatarId);
  },
);
