import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { organizationAccess } from "../utils/organization-access-middleware";
import { MAX_AVATAR_BYTES, saveTeamAvatarEffect } from "./avatar";
import {
  deleteTeamAvatarRouteEffect,
  getTeamEffectiveMembersEffect,
  listTeamHierarchyEffect,
  setTeamParentEffect,
} from "./controllers/team-cores";

const httpErrorSchema = v.object({ message: v.string() });

const avatarResponseSchema = v.object({
  id: v.string(),
  url: v.string(),
  size: v.number(),
});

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
