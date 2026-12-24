import { Effect } from "effect";
import { HTTPException } from "../../http-exception";
import * as v from "valibot";
import { listLinkedIdentitiesEffect } from "../../account-authentication/controllers/list-identities";
import {
  adminStatusEffect,
  listAdminOrganizationsEffect,
} from "../../admin/controllers/admin-queries";
import {
  createAgentEffect,
  deleteAgentAvatarEffect,
  deleteAgentEffect,
  listAgentsEffect,
  rotateAgentTokenEffect,
  saveAgentAvatarEffect,
} from "../../agent/index";
import {
  executeChatEffect,
  generateDashboardEffect,
  settingsEffect,
  updateMemberLimitsEffect,
  updateOrgSettingsEffect,
} from "../../ai/index";
import { getIdTokenEffect } from "../../oauth/controllers/get-id-token";
import {
  listOidcTeamSyncEffect,
  oidcTeamSyncBodySchema,
  saveOidcTeamSyncEffect,
} from "../../oidc-team-sync/controllers/team-sync";
import {
  deleteGrantEffect,
  getOrgPrivilegeEffect,
  grantBodySchema,
  grantParamsSchema,
  listGrantsEffect,
  orgPrivilegeBodySchema,
  putGrantEffect,
  resourceParamsSchema,
  setOrgPrivilegeEffect,
  validateResourceEffect,
} from "../../resource-grant/controllers/grants";
import { saveTeamAvatarEffect } from "../../team/avatar";
import {
  deleteTeamAvatarRouteEffect,
  getTeamEffectiveMembersEffect,
  listTeamHierarchyEffect,
  setTeamParentEffect,
} from "../../team/controllers/team-cores";
import getSettings from "../../utils/get-settings";
import { isInstanceAdmin } from "../../utils/is-instance-admin";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";
import {
  JSON_BODY_CONTENT_TYPE,
  wireJson,
  wireValidationFailure,
} from "./wire";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave C5 (KFL-438): the small contract groups — agent, ai, team,
 * resource-grant, admin, oidc-team-sync, oauth, account-authentication.
 *
 * Every endpoint replays the Hono face's exact chain. Where the Hono face
 * mounts a GROUP-level `.use()` gate (resource-grant's org access +
 * permission, admin's and oidc-team-sync's instance-admin gates), hono runs
 * that middleware BEFORE the route's own validators, and the executor has no
 * pre-validation context hook — so those routes carry no bodySchema and the
 * probe replays the gate then the validators in the hono order. Routes
 * without a group gate keep their validators on the executor's channels.
 *
 * Scoped out of the Effect face (STOP, not registered):
 * - mcp (13 routes): bespoke bearer/session auth; the global auth middleware
 *   skips /api/mcp, so the executor's authenticateApiRequest would 401 every
 *   request. Needs an executor auth hook.
 * - config (1 route): mounted at index.ts:682, BEFORE the wire-dispatch block
 *   at index.ts:857, so hono matches the config router first and the dispatch
 *   middleware never runs. Needs the mount moved after the wire block.
 * - GET /api/team/avatar/:id (binary, public): mounted inline at index.ts:588,
 *   also before the wire-dispatch block. Same fix as config.
 * - scheduler: no HTTP routes (4 crons only) — nothing to serve.
 *
 * Covered: 27 routes — agent 6, ai 5, team 5, resource-grant 5, admin 2,
 * oidc-team-sync 2, oauth 1, account-authentication 1.
 *
 * Chat / generate-dashboard success paths need a live AI provider (scoped out
 * like C2's provider-gated repo routes); the disabled/unconfigured and
 * validation faces are pinned.
 */

type Probe = NonNullable<WireEndpointConfig["probe"]>;

/** The four throw sites in this file are the sanctioned HTTPException family
 * (effect/README.md pattern 4) replaying hono's validator / group-gate faces. */
const validationFailure = (data: unknown, issues: readonly unknown[]) => {
  throw new HTTPException(400, {
    res: wireValidationFailure(data, issues),
  });
};

const malformedJson = () => {
  throw new HTTPException(400, {
    message: "Malformed JSON in request body",
  });
};

const assertSingleOrgMode = () => {
  if (!getSettings().singleOrgMode) {
    throw new HTTPException(404, {
      message:
        "OIDC claim mapping is only available in single-organization mode",
    });
  }
};

const assertInstanceAdmin = async (
  context: Parameters<Probe>[0]["context"],
) => {
  if (!(await isInstanceAdmin(context))) {
    throw new HTTPException(403, {
      message: "Instance administrator required",
    });
  }
};

/** admin's group gate, replayed at the probe position (preGuards carry the
 * oidc single-org 404, which hono runs before the admin check). */
const instanceAdminGate: Probe = async ({ context }) => {
  await assertInstanceAdmin(context);
};

/** validator("param", ...) replay. hono runs the route validators after a
 * group-level `.use()` middleware, so these run at the probe position. */
const validateParams = async (
  schema: v.GenericSchema,
  params: Record<string, string>,
) => {
  const result = await schema["~standard"].validate(params);
  if (result.issues) {
    validationFailure(params, [...result.issues]);
  }
  return (result as { value: Record<string, string> }).value;
};

/** validator("json", ...) replay, verbatim: content-type gate, malformed-json
 * 400, then the standard-validator failure face. */
const validateJson = async (schema: v.GenericSchema, request: Request) => {
  const contentType = request.headers.get("content-type");
  let raw: unknown = {};
  if (contentType && JSON_BODY_CONTENT_TYPE.test(contentType)) {
    try {
      raw = await request.json();
    } catch {
      malformedJson();
    }
  }
  const result = await schema["~standard"].validate(raw);
  if (result.issues) {
    validationFailure(raw, [...result.issues]);
  }
  return (result as { value: unknown }).value;
};

const settingsUpdateSchema = v.object({
  enabled: v.optional(v.boolean()),
  defaultTokenLimit: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(32768)),
  ),
  defaultCharacterLimit: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100000)),
  ),
  providerBaseUrl: v.optional(v.nullable(v.string())),
  providerModel: v.optional(v.nullable(v.string())),
  // null clears the stored key and falls back to instance env config.
  providerApiKey: v.optional(v.nullable(v.string())),
});

const memberLimitsSchema = v.object({
  tokenLimit: v.nullable(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(32768)),
  ),
  characterLimit: v.nullable(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100000)),
  ),
});

const chatSchema = v.object({
  message: v.pipe(v.string(), v.trim(), v.minLength(1)),
  taskId: v.optional(v.string()),
});

const dashboardSchema = v.object({
  tableId: v.pipe(v.string(), v.minLength(1)),
  description: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(4000)),
});

const teamParentSchema = v.object({
  organizationId: v.string(),
  parentTeamId: v.nullable(v.string()),
});
const teamQuery = v.object({ organizationId: v.string() });
const avatarSchema = v.object({
  contentType: v.string(),
  data: v.string(),
});

const fromParam: WireEndpointConfig["orgSources"] = [
  { type: "param", key: "organizationId" },
];
const fromQuery: WireEndpointConfig["orgSources"] = [
  { type: "query", key: "organizationId" },
];
const fromBody: WireEndpointConfig["orgSources"] = [
  { type: "body", key: "organizationId" },
];
const noSources: WireEndpointConfig["orgSources"] = [];

/** agent: no validators and no organization middleware on any route; the two
 * body-reading routes parse raw JSON (probe position = the handler's
 * `await c.req.json()`), so parse failures surface through app.onError. */
export const agentSpec: GroupSpec = {
  id: "c5Agent",
  prefix: "/api/agent",
  endpoints: [
    {
      id: "listAgents",
      method: "GET",
      path: "/",
      orgSources: noSources,
      orgAccess: false,
      core: ({ request, userId }) =>
        listAgentsEffect(
          new URL(request.url).searchParams.get("organizationId") ?? "",
          userId,
        ),
    },
    {
      id: "createAgent",
      method: "POST",
      path: "/",
      orgSources: noSources,
      orgAccess: false,
      probe: async ({ request }) => ({ body: await request.json() }),
      core: ({ userId, probeResult }) => {
        // The hono face dereferences the parsed body INSIDE runRoute, so a
        // null-body TypeError renders as runRoute's plain-text defect 500 —
        // the deref must execute inside the Effect pipeline (the executor's
        // core-construction catch would render it as handleAppError's JSON
        // 500 instead).
        return Effect.suspend(() => {
          const { body } = probeResult as { body: Record<string, unknown> };
          return Effect.map(
            createAgentEffect({
              userId,
              organizationId:
                typeof body.organizationId === "string"
                  ? body.organizationId
                  : "",
              name: typeof body.name === "string" ? body.name.trim() : "",
              permissions: body.permissions,
            }),
            (created) => wireJson(created, 201),
          );
        });
      },
    },
    {
      id: "rotateAgentToken",
      method: "POST",
      path: "/:id/token",
      orgSources: noSources,
      orgAccess: false,
      core: ({ params, userId }) =>
        Effect.map(rotateAgentTokenEffect(params.id ?? "", userId), (result) =>
          wireJson(result, 201),
        ),
    },
    {
      id: "deleteAgent",
      method: "DELETE",
      path: "/:id",
      orgSources: noSources,
      orgAccess: false,
      core: ({ params, userId }) => deleteAgentEffect(params.id ?? "", userId),
    },
    {
      id: "saveAgentAvatar",
      method: "PUT",
      path: "/:id/avatar",
      orgSources: noSources,
      orgAccess: false,
      probe: async ({ request }) => ({ body: await request.json() }),
      core: ({ params, userId, probeResult }) => {
        // Same inside-runRoute deref as the hono avatar handler (see the
        // createAgent probe note).
        return Effect.suspend(() => {
          const { body } = probeResult as { body: Record<string, unknown> };
          return saveAgentAvatarEffect({
            agentId: params.id ?? "",
            userId,
            contentType:
              typeof body.contentType === "string" ? body.contentType : "",
            data: typeof body.data === "string" ? body.data : "",
          });
        });
      },
    },
    {
      id: "deleteAgentAvatar",
      method: "DELETE",
      path: "/:id/avatar",
      orgSources: noSources,
      orgAccess: false,
      core: ({ params, userId }) =>
        deleteAgentAvatarEffect({ agentId: params.id ?? "", userId }),
    },
  ],
};

/** ai: every route validates its param (v.string(), infallible) then
 * organizationAccess.fromParam; permission checks live inside the cores. */
export const aiSpec: GroupSpec = {
  id: "c5Ai",
  prefix: "/api/ai",
  endpoints: [
    {
      id: "getAiSettings",
      method: "GET",
      path: "/organization/:organizationId/settings",
      orgSources: fromParam,
      core: ({ params, userId }) =>
        settingsEffect(params.organizationId ?? "", userId),
    },
    {
      id: "updateAiSettings",
      method: "PATCH",
      path: "/organization/:organizationId/settings",
      bodySchema: settingsUpdateSchema,
      orgSources: fromParam,
      core: ({ context, params, userId, body }) =>
        updateOrgSettingsEffect(
          context,
          params.organizationId ?? "",
          userId,
          body as v.InferOutput<typeof settingsUpdateSchema>,
        ),
    },
    {
      id: "updateAiMemberLimits",
      method: "PATCH",
      path: "/organization/:organizationId/members/:memberId/limits",
      bodySchema: memberLimitsSchema,
      orgSources: fromParam,
      core: ({ context, params, body }) =>
        updateMemberLimitsEffect(
          context,
          params.organizationId ?? "",
          params.memberId ?? "",
          body as v.InferOutput<typeof memberLimitsSchema>,
        ),
    },
    {
      id: "aiChat",
      method: "POST",
      path: "/organization/:organizationId/chat",
      bodySchema: chatSchema,
      orgSources: fromParam,
      core: ({ context, params, userId, body }) =>
        executeChatEffect(
          context,
          params.organizationId ?? "",
          userId,
          (body as v.InferOutput<typeof chatSchema>).message,
          (body as v.InferOutput<typeof chatSchema>).taskId,
        ),
    },
    {
      id: "aiGenerateDashboard",
      method: "POST",
      path: "/organization/:organizationId/generate-dashboard",
      bodySchema: dashboardSchema,
      orgSources: fromParam,
      core: ({ params, userId, body }) =>
        generateDashboardEffect(
          params.organizationId ?? "",
          userId,
          (body as v.InferOutput<typeof dashboardSchema>).tableId,
          (body as v.InferOutput<typeof dashboardSchema>).description,
        ),
    },
  ],
};

/** team: route-level validators then organizationAccess; the avatar routes
 * mount NO organization middleware on the hono face (orgAccess: false). */
export const teamSpec: GroupSpec = {
  id: "c5Team",
  prefix: "/api/team",
  endpoints: [
    {
      id: "teamHierarchy",
      method: "GET",
      path: "/hierarchy",
      querySchema: teamQuery,
      orgSources: fromQuery,
      core: ({ organizationId }) => listTeamHierarchyEffect(organizationId),
    },
    {
      id: "setTeamParent",
      method: "PUT",
      path: "/:teamId/parent",
      bodySchema: teamParentSchema,
      orgSources: fromBody,
      core: ({ params, organizationId, body }) =>
        setTeamParentEffect(
          params.teamId ?? "",
          organizationId,
          (body as v.InferOutput<typeof teamParentSchema>).parentTeamId,
        ),
    },
    {
      id: "teamEffectiveMembers",
      method: "GET",
      path: "/:teamId/effective-members",
      querySchema: teamQuery,
      orgSources: fromQuery,
      core: ({ params, organizationId }) =>
        getTeamEffectiveMembersEffect(params.teamId ?? "", organizationId),
    },
    checked<"PUT", "/team/:teamId/avatar">()({
      id: "saveTeamAvatar",
      method: "PUT",
      path: "/:teamId/avatar",
      bodySchema: avatarSchema,
      orgSources: noSources,
      orgAccess: false,
      core: ({ params, body }) =>
        saveTeamAvatarEffect({
          teamId: params.teamId ?? "",
          ...(body as v.InferOutput<typeof avatarSchema>),
        }),
    }),
    checked<"DELETE", "/team/:teamId/avatar">()({
      id: "deleteTeamAvatar",
      method: "DELETE",
      path: "/:teamId/avatar",
      orgSources: noSources,
      orgAccess: false,
      core: ({ params }) => deleteTeamAvatarRouteEffect(params.teamId ?? ""),
    }),
  ],
};

/** resource-grant: the group `.use()` mounts organizationAccess.fromParam +
 * requireOrganizationPermission(manage_settings) BEFORE the route validators,
 * so the probe replays validator("param") then validator("json") in that
 * order and no schema is declared on the executor's channels. */
const resourceGrantProbe =
  (paramSchema: v.GenericSchema, bodySchema?: v.GenericSchema): Probe =>
  async ({ params, request }) => {
    const validatedParams = await validateParams(paramSchema, params);
    if (!bodySchema) return { params: validatedParams, body: {} };
    return {
      params: validatedParams,
      body: await validateJson(bodySchema, request),
    };
  };

type ValidatedResource = {
  params: {
    organizationId: string;
    resourceType: "board" | "repo" | "table" | "project" | "initiative";
    resourceId: string;
    grantId?: string;
  };
  body: Record<string, unknown>;
};

export const resourceGrantSpec: GroupSpec = {
  id: "c5ResourceGrant",
  prefix: "/api/resource-grant",
  endpoints: [
    {
      id: "listResourceGrants",
      method: "GET",
      path: "/:organizationId/:resourceType/:resourceId",
      orgSources: fromParam,
      permission: { organization: ["manage_settings"] },
      probe: resourceGrantProbe(resourceParamsSchema),
      core: ({ probeResult }) =>
        Effect.gen(function* () {
          const { params } = probeResult as ValidatedResource;
          yield* validateResourceEffect(params);
          return yield* listGrantsEffect(params);
        }),
    },
    {
      id: "getResourceOrgPrivilege",
      method: "GET",
      path: "/:organizationId/:resourceType/:resourceId/org-privilege",
      orgSources: fromParam,
      permission: { organization: ["manage_settings"] },
      probe: resourceGrantProbe(resourceParamsSchema),
      core: ({ probeResult }) =>
        getOrgPrivilegeEffect((probeResult as ValidatedResource).params),
    },
    {
      id: "setResourceOrgPrivilege",
      method: "PUT",
      path: "/:organizationId/:resourceType/:resourceId/org-privilege",
      orgSources: fromParam,
      permission: { organization: ["manage_settings"] },
      probe: resourceGrantProbe(resourceParamsSchema, orgPrivilegeBodySchema),
      core: ({ probeResult }) => {
        const { params, body } = probeResult as ValidatedResource;
        return setOrgPrivilegeEffect(
          params,
          (body as v.InferOutput<typeof orgPrivilegeBodySchema>).orgPrivilege,
        );
      },
    },
    {
      id: "putResourceGrant",
      method: "PUT",
      path: "/:organizationId/:resourceType/:resourceId",
      orgSources: fromParam,
      permission: { organization: ["manage_settings"] },
      probe: resourceGrantProbe(resourceParamsSchema, grantBodySchema),
      core: ({ probeResult }) => {
        const { params, body } = probeResult as ValidatedResource;
        return putGrantEffect(
          params,
          body as v.InferOutput<typeof grantBodySchema>,
        );
      },
    },
    {
      id: "deleteResourceGrant",
      method: "DELETE",
      path: "/:organizationId/:resourceType/:resourceId/:grantId",
      orgSources: fromParam,
      permission: { organization: ["manage_settings"] },
      probe: resourceGrantProbe(grantParamsSchema),
      core: ({ probeResult }) =>
        deleteGrantEffect(
          (probeResult as ValidatedResource).params as v.InferOutput<
            typeof grantParamsSchema
          >,
        ),
    },
  ],
};

/** admin: group `.use("*")` instance-admin gate, no validators. */
export const adminSpec: GroupSpec = {
  id: "c5Admin",
  prefix: "/api/admin",
  endpoints: [
    {
      id: "adminStatus",
      method: "GET",
      path: "/status",
      orgSources: noSources,
      orgAccess: false,
      probe: instanceAdminGate,
      core: () => adminStatusEffect(),
    },
    {
      id: "adminOrganizations",
      method: "GET",
      path: "/organizations",
      orgSources: noSources,
      orgAccess: false,
      probe: instanceAdminGate,
      core: () => listAdminOrganizationsEffect(),
    },
  ],
};

/** oidc-team-sync: the group `.use("*")` gate is single-org 404 then
 * instance-admin 403, both BEFORE the json validator; the probe replays the
 * admin gate then the validator. */
export const oidcTeamSyncSpec: GroupSpec = {
  id: "c5OidcTeamSync",
  prefix: "/api/oidc-team-sync",
  endpoints: [
    {
      id: "listOidcTeamSync",
      method: "GET",
      path: "/",
      orgSources: noSources,
      orgAccess: false,
      preGuards: [async () => assertSingleOrgMode()],
      probe: instanceAdminGate,
      core: () => listOidcTeamSyncEffect(),
    },
    {
      id: "saveOidcTeamSync",
      method: "PUT",
      path: "/",
      orgSources: noSources,
      orgAccess: false,
      preGuards: [async () => assertSingleOrgMode()],
      probe: async ({ context, request }) => {
        await assertInstanceAdmin(context);
        return validateJson(oidcTeamSyncBodySchema, request);
      },
      core: ({ probeResult }) =>
        saveOidcTeamSyncEffect(
          probeResult as v.InferOutput<typeof oidcTeamSyncBodySchema>,
        ),
    },
  ],
};

/** oauth + account-authentication: user-scoped GETs, no org middleware. */
export const oauthSpec: GroupSpec = {
  id: "c5Oauth",
  prefix: "/api/oauth",
  endpoints: [
    checked<"GET", "/oauth/id-token">()({
      id: "oauthIdToken",
      method: "GET",
      path: "/id-token",
      orgSources: noSources,
      orgAccess: false,
      core: ({ userId }) => getIdTokenEffect(userId),
    }),
  ],
};

export const accountAuthenticationSpec: GroupSpec = {
  id: "c5AccountAuthentication",
  prefix: "/api/account-authentication",
  endpoints: [
    {
      id: "listAuthenticationIdentities",
      method: "GET",
      path: "/identities",
      orgSources: noSources,
      orgAccess: false,
      core: ({ userId }) => listLinkedIdentitiesEffect(userId),
    },
  ],
};
