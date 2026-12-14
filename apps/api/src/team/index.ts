import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { schema } from "../database";
import { Database } from "../database/service";
import { runRoute } from "../effect/route";
import { publishEvent } from "../events";
import { organizationAccess } from "../utils/organization-access-middleware";
import {
  deleteTeamAvatarEffect,
  MAX_AVATAR_BYTES,
  saveTeamAvatarEffect,
} from "./avatar";
import {
  getEffectiveTeamMembersEffect,
  wouldCreateTeamCycleEffect,
} from "./effective-membership";
import {
  TeamCycleError,
  TeamNotFoundError,
  TeamParentNotFoundError,
} from "./errors";

const httpErrorSchema = v.object({ message: v.string() });

const avatarResponseSchema = v.object({
  id: v.string(),
  url: v.string(),
  size: v.number(),
});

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

const setTeamParentEffect = Effect.fn("team.setParent")(function* (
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

const listTeamHierarchyEffect = Effect.fn("team.hierarchy")(function* (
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

const getTeamEffectiveMembersEffect = Effect.fn("team.effectiveMembers")(
  function* (teamId: string, organizationId: string) {
    const target = yield* findTeamInOrganizationEffect(teamId, organizationId);
    if (!target) {
      return yield* new TeamNotFoundError({ message: "Team not found" });
    }
    return yield* getEffectiveTeamMembersEffect(teamId);
  },
);

const deleteTeamAvatarRouteEffect = Effect.fn("team.deleteAvatarRoute")(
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

/**
 * Sub-team endpoints. Team CRUD itself lives in Better Auth's organization
 * plugin; these cover what it cannot express — the parent link and the
 * transitively-resolved member list.
 */
const team = new Hono<{
  Variables: {
    userId: string;
    organizationId: string;
  };
}>()
  .get(
    "/hierarchy",
    describeRoute({
      operationId: "getTeamHierarchy",
      tags: ["Teams"],
      description:
        "Parent links for every team in the organization. Served here rather than through Better Auth's listTeams because its client strips fields it does not know at parse time.",
      responses: {
        200: {
          description: "Teams with their parent ids",
          content: {
            "application/json": {
              schema: resolver(
                v.array(
                  v.object({
                    id: v.string(),
                    parentTeamId: v.nullable(v.string()),
                  }),
                ),
              ),
            },
          },
        },
      },
    }),
    validator("query", v.object({ organizationId: v.string() })),
    organizationAccess.fromQuery(),
    async (c) => {
      const organizationId = c.get("organizationId");
      const rows = await runRoute(listTeamHierarchyEffect(organizationId));
      return c.json(rows);
    },
  )
  .put(
    "/:teamId/parent",
    describeRoute({
      operationId: "setTeamParent",
      tags: ["Teams"],
      description:
        "Set or clear a team's parent team (sub-teams). Members of a sub-team count as members of every ancestor team, resolved at query time. Rejects cycles and cross-organization parents.",
      responses: {
        200: {
          description: "Updated team",
          content: {
            "application/json": {
              schema: resolver(
                v.object({
                  id: v.string(),
                  parentTeamId: v.nullable(v.string()),
                }),
              ),
            },
          },
        },
      },
    }),
    validator("param", v.object({ teamId: v.string() })),
    validator(
      "json",
      v.object({
        organizationId: v.string(),
        parentTeamId: v.nullable(v.string()),
      }),
    ),
    organizationAccess.fromBody(),
    async (c) => {
      const { teamId } = c.req.valid("param");
      const { parentTeamId } = c.req.valid("json");
      const organizationId = c.get("organizationId");
      return c.json(
        await runRoute(
          setTeamParentEffect(teamId, organizationId, parentTeamId),
        ),
      );
    },
  )
  .get(
    "/:teamId/effective-members",
    describeRoute({
      operationId: "getEffectiveTeamMembers",
      tags: ["Teams"],
      description:
        "Members of a team including everyone inherited from its sub-teams. Inherited rows carry the sub-team that contributes them (viaTeamId/viaTeamName); direct members have both null.",
      responses: {
        200: {
          description: "Effective members with provenance",
          content: {
            "application/json": {
              schema: resolver(
                v.array(
                  v.object({
                    userId: v.string(),
                    viaTeamId: v.nullable(v.string()),
                    viaTeamName: v.nullable(v.string()),
                  }),
                ),
              ),
            },
          },
        },
      },
    }),
    validator("param", v.object({ teamId: v.string() })),
    validator("query", v.object({ organizationId: v.string() })),
    organizationAccess.fromQuery(),
    async (c) => {
      const { teamId } = c.req.valid("param");
      const organizationId = c.get("organizationId");
      return c.json(
        await runRoute(getTeamEffectiveMembersEffect(teamId, organizationId)),
      );
    },
  )
  .put(
    "/:teamId/avatar",
    describeRoute({
      operationId: "uploadTeamAvatar",
      tags: ["Teams"],
      description: `Store a base64 encoded avatar (PNG, JPEG, or WebP, up to ${Math.floor(MAX_AVATAR_BYTES / 1024)}KB) for a team and return its public URL. Also sets the team's image field.`,
      responses: {
        200: {
          description: "Avatar stored",
          content: {
            "application/json": { schema: resolver(avatarResponseSchema) },
          },
        },
        400: {
          description: "Validation error",
          content: {
            "application/json": { schema: resolver(httpErrorSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ teamId: v.string() })),
    validator(
      "json",
      v.object({
        contentType: v.string(),
        data: v.string(),
      }),
    ),
    async (c) => {
      const { teamId } = c.req.valid("param");
      const { contentType, data } = c.req.valid("json");
      return c.json(
        await runRoute(saveTeamAvatarEffect({ teamId, contentType, data })),
      );
    },
  )
  .delete(
    "/:teamId/avatar",
    describeRoute({
      operationId: "deleteTeamAvatar",
      tags: ["Teams"],
      description: "Remove a team's uploaded avatar and clear its image field",
      responses: {
        200: {
          description: "Avatar removed",
          content: {
            "application/json": {
              schema: resolver(v.object({ deleted: v.boolean() })),
            },
          },
        },
      },
    }),
    validator("param", v.object({ teamId: v.string() })),
    async (c) => {
      const { teamId } = c.req.valid("param");
      return c.json(await runRoute(deleteTeamAvatarRouteEffect(teamId)));
    },
  );

export default team;
