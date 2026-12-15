import { Effect } from "effect";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { publishEvent } from "../events";
import { IdentityNotFoundError } from "../identity/errors";
import { listIdentityAliasesEffect } from "../identity/list-identity-aliases";
import { renameOrganizationSlugEffect } from "../identity/rename-identity";
import { resolveTicketIdentityEffect } from "../identity/resolve-ticket-identity";
import { getResourcePrivilege, privilegeAllows } from "../resource-access";
import { isInstanceAdmin } from "../utils/is-instance-admin";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import { validateOrganizationAccess } from "../utils/validate-organization-access";
import {
  deleteOrganizationAvatarEffect,
  MAX_AVATAR_BYTES,
  saveOrganizationAvatarEffect,
} from "./avatar";
import { getOrganizationMembersEffect } from "./controllers/get-organization-members";
import { getOrganizationPrincipalsEffect } from "./controllers/get-organization-principals";
import { listOrganizationsEffect } from "./controllers/list-organizations";
import {
  getVisibilityDefaultsEffect,
  updateVisibilityDefaultsEffect,
  visibilityDefaultsBodySchema,
} from "./controllers/visibility-defaults";
import { OrganizationNotFoundError } from "./errors";

const httpErrorSchema = v.object({ message: v.string() });

/**
 * The pre-migration handler swallowed every access-check failure (access
 * denied, resource hidden, db error alike) into a bare 404 "Ticket not
 * found" — the typed wrapper keeps that face byte-identically.
 */
const resolveAccessibleTicketIdentityEffect = Effect.fn(
  "organization.resolveAccessibleTicketIdentity",
)(function* (
  organizationSlug: string,
  ticketKey: string,
  userId: string,
  apiKeyId: string | undefined,
) {
  // The pre-migration resolve ran OUTSIDE the handler's try/catch: a db
  // failure surfaces raw (500), only access-check failures collapse to 404.
  const identity = yield* resolveTicketIdentityEffect(
    organizationSlug,
    ticketKey,
  );
  if (!identity) {
    return yield* new IdentityNotFoundError({ message: "Ticket not found" });
  }
  yield* Effect.tryPromise({
    try: async () => {
      await validateOrganizationAccess(
        userId,
        identity.organization.id,
        apiKeyId,
      );
      const privilege = await getResourcePrivilege({
        organizationId: identity.organization.id,
        resourceType: "board",
        resourceId: identity.board.id,
        userId,
      });
      if (!privilegeAllows(privilege, "view")) throw new Error("denied");
      return true;
    },
    catch: () => new IdentityNotFoundError({ message: "Ticket not found" }),
  });
  return identity;
});

const avatarResponseSchema = v.object({
  id: v.string(),
  url: v.string(),
  size: v.number(),
});

const organization = new Hono<{
  Variables: {
    userId: string;
    organizationId: string;
    apiKey: { id: string; metadata?: string | null } | null;
  };
}>()
  .get(
    "/:organizationSlug/ticket/:ticketKey",
    describeRoute({
      operationId: "resolveTicketIdentity",
      tags: ["Tickets"],
      description:
        "Resolve a canonical or historical ticket key, with legacy opaque-ID fallback",
      responses: {
        200: { description: "Canonical ticket identity" },
        404: { description: "Ticket not found" },
      },
    }),
    validator(
      "param",
      v.object({ organizationSlug: v.string(), ticketKey: v.string() }),
    ),
    async (c) => {
      const { organizationSlug, ticketKey } = c.req.valid("param");
      const identity = await runRoute(
        resolveAccessibleTicketIdentityEffect(
          organizationSlug,
          ticketKey,
          c.get("userId"),
          c.get("apiKey")?.id,
        ),
      );
      return c.json(identity);
    },
  )
  .get(
    "/:organizationId/identity-aliases",
    validator("param", v.object({ organizationId: v.string() })),
    organizationAccess.fromParam("organizationId"),
    async (c) => {
      const inventory = await runRoute(
        Effect.mapError(
          listIdentityAliasesEffect(c.get("organizationId")),
          () =>
            new OrganizationNotFoundError({
              message: "Organization not found",
            }),
        ),
      );
      return c.json(inventory);
    },
  )
  .put(
    "/:organizationId/slug",
    validator("param", v.object({ organizationId: v.string() })),
    validator("json", v.object({ slug: v.string() })),
    organizationAccess.fromParam("organizationId"),
    async (c) => {
      if (!(await isInstanceAdmin(c))) {
        throw new HTTPException(403, {
          message: "Instance administrator required",
        });
      }
      return c.json(
        await runRoute(
          renameOrganizationSlugEffect(
            c.get("organizationId"),
            c.req.valid("json").slug,
          ),
        ),
      );
    },
  )
  .get(
    "/",
    describeRoute({
      operationId: "listOrganizations",
      tags: ["Organizations"],
      description:
        "List organizations the authenticated principal can access. Works for user sessions AND agent/API keys — agent keys see only the organization they are scoped to. (The Better Auth /api/auth/organization/list route is session-only, which left agents unable to discover organization ids.)",
      responses: {
        200: {
          description: "Organizations visible to the caller",
          content: {
            "application/json": {
              schema: resolver(
                v.array(
                  v.object({
                    id: v.string(),
                    name: v.string(),
                    slug: v.string(),
                    logo: v.nullable(v.string()),
                    role: v.optional(v.string()),
                  }),
                ),
              ),
            },
          },
        },
      },
    }),
    async (c) => {
      const userId = c.get("userId");
      const apiKey = c.get("apiKey");
      return c.json(
        await runRoute(listOrganizationsEffect(userId, apiKey?.metadata)),
      );
    },
  )
  .get(
    "/:organizationId/members",
    describeRoute({
      operationId: "getOrganizationMembers",
      tags: ["Organizations"],
      description: "Get all members of a organization",
      responses: {
        200: {
          description: "List of organization members",
          content: {
            "application/json": {
              schema: resolver(
                v.array(
                  v.object({
                    id: v.string(),
                    name: v.string(),
                    email: v.string(),
                    image: v.nullable(v.string()),
                    role: v.string(),
                  }),
                ),
              ),
            },
          },
        },
      },
    }),
    validator("param", v.object({ organizationId: v.string() })),
    organizationAccess.fromParam("organizationId"),
    async (c) => {
      const organizationId = c.get("organizationId");
      const members = await runRoute(
        getOrganizationMembersEffect(organizationId),
      );
      return c.json(members);
    },
  )
  .get(
    "/:organizationId/principals",
    describeRoute({
      operationId: "getOrganizationPrincipals",
      tags: ["Organizations"],
      description:
        'List the organization\'s member principals with an explicit `kind` discriminator ("user" or "agent"). Better Auth\'s organization listMembers hard-codes its user projection to {id,name,email,image}, stripping `user.role`, so clients cannot otherwise tell agent principals from human members.',
      responses: {
        200: {
          description: "List of organization principals",
          content: {
            "application/json": {
              schema: resolver(
                v.array(
                  v.object({
                    id: v.string(),
                    name: v.string(),
                    email: v.string(),
                    image: v.nullable(v.string()),
                    kind: v.picklist(["user", "agent"]),
                  }),
                ),
              ),
            },
          },
        },
      },
    }),
    validator("param", v.object({ organizationId: v.string() })),
    organizationAccess.fromParam("organizationId"),
    async (c) =>
      c.json(
        await runRoute(
          getOrganizationPrincipalsEffect(c.get("organizationId")),
        ),
      ),
  )
  .get(
    "/:organizationId/visibility-defaults",
    describeRoute({
      operationId: "getOrganizationVisibilityDefaults",
      tags: ["Organizations"],
      description:
        "Read the organization-wide default member privilege and the optional per-resource-type overrides. Requires manage_settings because the page it backs is the settings editor.",
      responses: { 200: { description: "Visibility defaults" } },
    }),
    validator("param", v.object({ organizationId: v.string() })),
    organizationAccess.fromParam("organizationId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) =>
      c.json(
        await runRoute(getVisibilityDefaultsEffect(c.get("organizationId"))),
      ),
  )
  .put(
    "/:organizationId/visibility-defaults",
    describeRoute({
      operationId: "updateOrganizationVisibilityDefaults",
      tags: ["Organizations"],
      description:
        "Update the org-wide default privilege and per-resource-type overrides (absent key = inherit). Owners/admins always retain manage regardless of these defaults.",
      responses: { 200: { description: "Updated visibility defaults" } },
    }),
    validator("param", v.object({ organizationId: v.string() })),
    validator("json", visibilityDefaultsBodySchema),
    organizationAccess.fromParam("organizationId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const organizationId = c.get("organizationId");
      const updated = await runRoute(
        Effect.gen(function* () {
          const result = yield* updateVisibilityDefaultsEffect(
            organizationId,
            c.req.valid("json"),
          );
          yield* Effect.promise(() =>
            Promise.resolve(
              publishEvent("resource-access.changed", { organizationId }),
            ),
          );
          return result;
        }),
      );
      return c.json(updated);
    },
  )
  .put(
    "/:organizationId/avatar",
    describeRoute({
      operationId: "uploadOrganizationAvatar",
      tags: ["Organizations"],
      description: `Store a base64 encoded organization logo (PNG, JPEG, or WebP, up to ${Math.floor(MAX_AVATAR_BYTES / 1024)}KB) and return its public URL. Requires organization manage_settings (owner/admin).`,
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
        404: { description: "Organization not found" },
      },
    }),
    validator("param", v.object({ organizationId: v.string() })),
    validator(
      "json",
      v.object({
        contentType: v.string(),
        data: v.string(),
      }),
    ),
    organizationAccess.fromParam("organizationId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) => {
      const { organizationId } = c.req.valid("param");
      const { contentType, data } = c.req.valid("json");
      const saved = await runRoute(
        saveOrganizationAvatarEffect({ organizationId, contentType, data }),
      );
      if (!saved) {
        throw new HTTPException(404, { message: "Organization not found" });
      }
      return c.json(saved);
    },
  )
  .delete(
    "/:organizationId/avatar",
    describeRoute({
      operationId: "deleteOrganizationAvatar",
      tags: ["Organizations"],
      description:
        "Remove the organization's uploaded logo. Requires organization manage_settings (owner/admin).",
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
    validator("param", v.object({ organizationId: v.string() })),
    organizationAccess.fromParam("organizationId"),
    requireOrganizationPermission({ organization: ["manage_settings"] }),
    async (c) =>
      c.json(
        await runRoute(
          deleteOrganizationAvatarEffect(c.req.valid("param").organizationId),
        ),
      ),
  );

export default organization;
