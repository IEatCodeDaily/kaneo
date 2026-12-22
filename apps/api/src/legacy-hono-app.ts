/*
  C1a: the Hono composition, moved out of index.ts. createApp() in index.ts
  returns it; the plain fetch path (app-fetch.ts) is its successor and is not
  used in production yet. C1b switches createServer to createFetch and
  deletes this file.
*/

import type { Session, User } from "better-auth/types";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import accountAuthentication from "./account-authentication";
import activity from "./activity";
import admin from "./admin";
import agent from "./agent";
import ai from "./ai";
import { auth, crossSiteCookies, trustedOrigins } from "./auth";
import board from "./board";
import { getPublicBoardHandler } from "./board/controllers/get-public-board";
import column from "./column";
import comment from "./comment";
import config from "./config";
import dataTable from "./data-table";
import {
  getPublicFormHandler,
  submitPublicFormHandler,
} from "./data-table/controllers";
import discordIntegration from "./discord-integration";
import { assetParamsSchema, getAssetHandler } from "./edge/asset";
import {
  authDeviceHandler,
  authDeviceQuerySchema,
  authWildcardHandler,
  getSessionHandler,
} from "./edge/auth";
import { healthHandler } from "./edge/health";
import {
  commentSpec,
  milestoneSpec,
  workflowRuleSpec,
} from "./effect/http/group-specs-a1";
import {
  externalLinkSpec,
  searchSpec,
  taskTemplateSpec,
} from "./effect/http/group-specs-a2";
import { activitySpec, flagSpec } from "./effect/http/group-specs-a2b";
import { taskRelationSpec } from "./effect/http/group-specs-a3-relation";
import { timeEntrySpec } from "./effect/http/group-specs-a3b-time-entry";
import { invitationSpec } from "./effect/http/group-specs-a3c-invitation";
import { avatarSpec } from "./effect/http/group-specs-a3d-avatar";
import { boardSpec } from "./effect/http/group-specs-a4-board";
import { organizationSpec } from "./effect/http/group-specs-a5-org";
import { taskSpec } from "./effect/http/group-specs-a6-task";
import {
  discordIntegrationSpec,
  genericWebhookIntegrationSpec,
  giteaIntegrationSpec,
  githubIntegrationSpec,
  slackIntegrationSpec,
  telegramIntegrationSpec,
} from "./effect/http/group-specs-b1-integrations";
import { dataTableSpec } from "./effect/http/group-specs-b2-data-table";
import { projectSpec } from "./effect/http/group-specs-c1-project";
import { repoSpec } from "./effect/http/group-specs-c2-repo";
import {
  githubDelegationSpec,
  initiativeSpec,
} from "./effect/http/group-specs-c3-initiative";
import {
  notificationPreferencesSpec,
  notificationSpec,
  organizationGithubSpec,
} from "./effect/http/group-specs-c4-notification";
import {
  accountAuthenticationSpec,
  adminSpec,
  agentSpec,
  aiSpec,
  oauthSpec,
  oidcTeamSyncSpec,
  resourceGrantSpec,
  teamSpec,
} from "./effect/http/group-specs-c5-small";
import {
  columnWireHandler,
  createWireDispatchMiddleware,
  labelWireHandler,
  matchesColumnRoute,
  matchesLabelRoute,
  registerFactoryGroup,
} from "./effect/http/serve";
import { eventContext } from "./events";
import externalLink from "./external-link";
import flag from "./flag";
import genericWebhookIntegration from "./generic-webhook-integration";
import giteaIntegration, { handleGiteaWebhookRoute } from "./gitea-integration";
import githubDelegation, {
  handleGitHubDelegationCallback,
} from "./github-delegation";
import githubIntegration, {
  handleGithubWebhookRoute,
} from "./github-integration";
import initiative from "./initiative";
import { getInstanceStatusHandler } from "./instance/controllers/get-instance-status";
import invitation from "./invitation";
import { getInvitationDetailsHandler } from "./invitation/controllers/get-invitation-details";
import label from "./label";
import mcpRoutes, { mcpWellKnownRoutes } from "./mcp";
import milestone from "./milestone";
import notification from "./notification";
import notificationPreferences from "./notification-preferences";
import oauth from "./oauth";
import oidcTeamSync from "./oidc-team-sync";
import { handleAppError } from "./on-error";
import kaneoSpec from "./openapi/kaneo-paths.json";
import organization from "./organization";
import {
  getOrganizationAvatarHandler,
  organizationAvatarParamsSchema,
} from "./organization/avatar";
import organizationGithub from "./organization-github";
import { handleOrganizationGithubInstallCallback } from "./organization-github/install-callback";
import project from "./project";
import repo from "./repo";
import resourceGrant from "./resource-grant";
import search from "./search";
import slackIntegration from "./slack-integration";
import task from "./task";
import { getPublicTicketEmbedHandler } from "./task/controllers/get-public-ticket-embed";
import taskRelation from "./task-relation";
import taskTemplate from "./task-template";
import team from "./team";
import {
  getTeamAvatarHandler,
  teamAvatarParamsSchema,
} from "./team/controllers/get-team-avatar";
import telegramIntegration from "./telegram-integration";
import timeEntry from "./time-entry";
import user from "./user";
import {
  avatarParamsSchema,
  getUserAvatarHandler,
} from "./user/controllers/get-avatar";
import { authenticateApiRequest } from "./utils/authenticate-api-request";
import { crossSiteCookieGuard } from "./utils/cross-site-cookie-guard";
import {
  dedupeOperationIds,
  ensureOperationSummaries,
  markOptionalSchemaFieldsNullable,
  mergeOpenApiSpecs,
  normalizeApiServerUrl,
  normalizeEmptyAndEnumSchemas,
  normalizeEmptyRequiredArrays,
  normalizeMalformedPropertySchemas,
  normalizeNullableSchemasForOpenApi30,
  normalizeOrganizationAuthOperations,
} from "./utils/openapi-spec";
import {
  teamsLinkPreviewHandler,
  teamsMessagesHandler,
  teamsUnfurlConfigFromEnv,
} from "./utils/teams-unfurl";
import workflowRule from "./workflow-rule";
import {
  addConnection,
  addUserConnection,
  removeConnection,
  removeUserConnection,
} from "./ws";
import { authorizeBoardSocket, authorizeUserSocket } from "./ws/authorize";
import { upgradeWebSocket } from "./ws/bun-adapter";

type ApiKey = {
  id: string;
  userId: string;
  enabled: boolean;
  permissions: Record<string, string[]> | null;
  name?: string | null;
  metadata?: Record<string, unknown> | null;
};

type AppVariables = {
  Variables: {
    user: User | null;
    session: Session | null;
    userId: string;
    apiKey?: ApiKey;
  };
};

type ApiVariables = {
  Variables: {
    user: User | null;
    session: Session | null;
    userId: string;
    userEmail: string;
    apiKey?: ApiKey;
  };
};

export function createLegacyHonoApp(
  options: { effectWireFaces?: boolean } = {},
) {
  // Dual-serve shadow switch: when false, ALL migrated groups (label,
  // column, and the factory groups) are served by the Hono routes only
  // (the wire-parity suites' hono-face harness uses this).
  const effectWireFaces = options.effectWireFaces ?? true;
  const app = new Hono<AppVariables>();

  app.onError(handleAppError);
  const corsOriginSource = [
    process.env.CORS_ORIGINS,
    process.env.KANEO_CLIENT_URL,
  ].find((value) => value?.trim());
  const corsOrigins = corsOriginSource
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const reflectUnconfiguredOrigins = process.env.NODE_ENV !== "production";

  if (!corsOrigins && !reflectUnconfiguredOrigins) {
    console.warn(
      "[cors] Neither CORS_ORIGINS nor KANEO_CLIENT_URL is set, so cross-origin requests are refused. Same-origin deployments (the bundled image) are unaffected; set KANEO_CLIENT_URL if the web app is served from another origin.",
    );
  }

  app.use(
    "*",
    cors({
      credentials: true,
      // The Electric shape client reads response headers by name and fails
      // its sync when CORS hides them (cross-origin dev: :5173 -> :1337).
      exposeHeaders: [
        "electric-handle",
        "electric-offset",
        "electric-cursor",
        "electric-schema",
      ],
      origin: (origin) => {
        // Reflecting an arbitrary origin alongside credentials lets any site
        // read authenticated responses, so it stays a development convenience.
        if (!corsOrigins) {
          return reflectUnconfiguredOrigins ? origin || "*" : null;
        }

        if (!origin) {
          return null;
        }

        return corsOrigins.includes(origin) ? origin : null;
      },
    }),
  );

  // SameSite=None session cookies ride along on cross-site requests; refuse
  // those that carry a foreign Origin (CSRF / cross-site WebSocket hijack).
  if (crossSiteCookies) {
    app.use("*", crossSiteCookieGuard(trustedOrigins));
  }

  const api = new Hono<ApiVariables>();

  api.get("/health", () => healthHandler());

  api.get(
    "/instance/status",
    describeRoute({
      operationId: "getInstanceStatus",
      tags: ["Instance"],
      description:
        "Public instance setup status. When hasUsers is false the next signup becomes the instance admin.",
      security: [],
      responses: {
        200: {
          description: "Instance status",
          content: {
            "application/json": {
              schema: resolver(
                v.object({
                  hasUsers: v.boolean(),
                  hasAdmin: v.boolean(),
                }),
              ),
            },
          },
        },
      },
    }),
    async () => getInstanceStatusHandler(),
  );

  const publicBoardApi = api.get("/public-board/:id", async (c) => {
    const board = await getPublicBoardHandler(c.req.param());

    return c.json(board);
  });

  /*
    KFL-177: minimal public ticket embed for Teams/Discord/Telegram/Outline.
    Registered here, alongside the other public routes and BEFORE the auth
    middleware, because an embed is fetched by a third-party site with no
    Kaneo session. Returns only ticket key, title and organization name; the
    controller 404s (never 403s) on a private board so the endpoint cannot be
    used to probe which ticket ids exist.
  */
  const publicTicketEmbedApi = api.get("/public-ticket-embed/:id", async (c) =>
    getPublicTicketEmbedHandler(c.req.param()),
  );

  /*
    Public data-table forms (nocodb-parity #10): anonymous create-only
    submissions through an unguessable slug, registered BEFORE the auth
    middleware like the other public routes. The controller 404s (never
    403s) for missing/revoked/flag-disabled so the slug space cannot be
    probed, and never returns stored rows.
  */
  api.get("/public-form/:slug", async (c) =>
    getPublicFormHandler(c.req.param()),
  );
  api.post("/public-form/:slug", async (c) =>
    submitPublicFormHandler(c.req.raw, c.req.param()),
  );

  // Teams link unfurling: Bot Framework calls this server-to-server (signed
  // JWT, no cookies), so it sits with the other pre-auth webhooks.
  const teamsUnfurlConfig = teamsUnfurlConfigFromEnv();
  if (teamsUnfurlConfig) {
    const teamsMessages = teamsMessagesHandler(teamsUnfurlConfig);
    api.post("/teams/messages", (c) => teamsMessages(c.req.raw));
    api.get("/teams/link-preview", (c) => teamsLinkPreviewHandler(c.req.raw));
  }

  api.post("/repo/webhook/github", (c) => handleGithubWebhookRoute(c.req.raw));
  // GitHub returns here as a browser navigation, before API auth middleware.
  // The handler revalidates the initiating Better Auth session and OAuth state.
  api.get("/github-delegation/callback", (c) =>
    handleGitHubDelegationCallback(c.req.raw),
  );
  api.get("/organization-github/install-callback", (c) =>
    handleOrganizationGithubInstallCallback(c.req.raw),
  );

  api.post("/repo/webhook/gitea", (c) => handleGiteaWebhookRoute(c.req.raw));

  const invitationPublicApi = api.get("/invitation/public/:id", async (c) => {
    const result = await getInvitationDetailsHandler(c.req.param());
    return c.json(result);
  });

  api.get(
    "/auth/get-session",
    describeRoute({
      operationId: "getSession",
      tags: ["Authentication"],
      description: "Get the current authenticated session",
      security: [],
      responses: {
        200: {
          description: "Current session details or null when unauthenticated",
          content: {
            "application/json": { schema: resolver(v.any()) },
          },
        },
      },
    }),
    async (c) => getSessionHandler(c.req.raw),
  );

  api.get(
    "/asset/:id",
    describeRoute({
      operationId: "getAsset",
      tags: ["Assets"],
      description: "Download an uploaded asset by ID",
      security: [],
      responses: {
        200: {
          description: "The requested asset binary stream",
          content: {
            "*/*": { schema: { type: "string", format: "binary" } },
          },
        },
      },
    }),
    validator("param", assetParamsSchema),
    async (c) => getAssetHandler(c.req.raw, c.req.param()),
  );

  api.get(
    "/user/avatar/:id",
    describeRoute({
      operationId: "getUserAvatar",
      tags: ["User"],
      description: "Download a user avatar by its avatar ID",
      security: [],
      responses: {
        200: {
          description: "The avatar image",
          content: {
            "image/*": { schema: { type: "string", format: "binary" } },
          },
        },
        404: {
          description: "Avatar not found",
        },
      },
    }),
    validator("param", avatarParamsSchema),
    async (c) => getUserAvatarHandler(c.req.raw, c.req.param()),
  );

  api.get(
    "/team/avatar/:id",
    describeRoute({
      operationId: "getTeamAvatar",
      tags: ["Teams"],
      description: "Download a team avatar by its avatar ID",
      security: [],
      responses: {
        200: {
          description: "The avatar image",
          content: {
            "image/*": { schema: { type: "string", format: "binary" } },
          },
        },
        404: {
          description: "Avatar not found",
        },
      },
    }),
    validator("param", teamAvatarParamsSchema),
    async (c) => getTeamAvatarHandler(c.req.raw, c.req.param()),
  );

  api.get(
    "/organization/avatar/:organizationId",
    describeRoute({
      operationId: "getOrganizationAvatar",
      tags: ["Organizations"],
      description:
        "Download an organization's logo by its organization ID (public, cacheable by content ETag)",
      security: [],
      responses: {
        200: {
          description: "The logo image",
          content: {
            "image/*": { schema: { type: "string", format: "binary" } },
          },
        },
        404: {
          description: "Organization or logo not found",
        },
      },
    }),
    validator("param", organizationAvatarParamsSchema),
    async (c) => getOrganizationAvatarHandler(c.req.raw, c.req.param()),
  );

  const configApi = api.route("/config", config);

  const serverUrl = normalizeApiServerUrl(
    process.env.KANEO_API_URL || "https://cloud.kaneo.app",
  );

  api.get("/openapi", async (c) => {
    // The merge is shallow and the normalizers mutate nested schemas.
    const spec = {
      ...structuredClone(kaneoSpec),
      servers: [{ url: serverUrl, description: "Kaneo API Server" }],
    };

    let authSpec: Record<string, unknown> = {};
    try {
      authSpec = (await auth.api.generateOpenAPISchema()) as Record<
        string,
        unknown
      >;
    } catch (error) {
      console.error("Failed to generate Better Auth OpenAPI schema:", error);
    }

    const normalizedAuthSpec = normalizeOrganizationAuthOperations(authSpec);
    return c.json(
      ensureOperationSummaries(
        dedupeOperationIds(
          markOptionalSchemaFieldsNullable(
            normalizeNullableSchemasForOpenApi30(
              normalizeEmptyAndEnumSchemas(
                normalizeEmptyRequiredArrays(
                  normalizeMalformedPropertySchemas(
                    mergeOpenApiSpecs(spec, normalizedAuthSpec),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  });

  // Better Auth serves GET /auth/device as JSON. Browsers that open the API URL
  // directly expect a page — redirect full document navigations to the web app.

  api.get(
    "/auth/device",
    describeRoute({
      operationId: "getDeviceAuthorizationPage",
      tags: ["Authentication"],
      description:
        "Redirect browser-based device authorization requests to the web UI",
      security: [],
      parameters: [
        {
          name: "user_code",
          in: "query",
          required: false,
          schema: {
            type: "string",
          },
          description: "The device authorization user code.",
        },
        {
          name: "ui",
          in: "query",
          required: false,
          schema: {
            type: "string",
            enum: ["1"],
          },
          description: "Force a redirect to the web UI.",
        },
      ],
      responses: {
        302: {
          description: "Redirects the browser to the web app device screen",
        },
        200: {
          description: "Device authorization payload from Better Auth",
          content: {
            "application/json": { schema: resolver(v.any()) },
          },
        },
      },
    }),
    validator("query", authDeviceQuerySchema),
    async (c) => authDeviceHandler(c.req.raw),
  );

  api.on(["POST", "GET", "PUT", "DELETE"], "/auth/*", async (c) =>
    authWildcardHandler(c.req.raw),
  );

  api.route("/", mcpRoutes);

  // F2a dual-serve: the Effect HttpApi face shadows the 8 declared label
  // routes INSIDE the chain, so the app-level CORS and cross-site-cookie
  // guards above still run for every request, whichever face serves it.
  // Effect HttpApi faces for the migrated contract groups - label, column,
  // and the factory-declared workflow-rule, milestone and comment groups -
  // registered BEFORE the auth middleware: each face performs its own
  // authentication (the same authenticateApiRequest implementation).
  if (effectWireFaces) {
    api.use(
      "/label/*",
      createWireDispatchMiddleware(matchesLabelRoute, labelWireHandler),
    );
    api.use(
      "/column/*",
      createWireDispatchMiddleware(matchesColumnRoute, columnWireHandler),
    );
    for (const spec of [
      workflowRuleSpec,
      milestoneSpec,
      commentSpec,
      taskTemplateSpec,
      externalLinkSpec,
      searchSpec,
      flagSpec,
      activitySpec,
      taskRelationSpec,
      timeEntrySpec,
      invitationSpec,
      avatarSpec,
      boardSpec,
      organizationSpec,
      taskSpec,
      dataTableSpec,
      projectSpec,
      repoSpec,
      initiativeSpec,
      githubDelegationSpec,
      notificationSpec,
      notificationPreferencesSpec,
      organizationGithubSpec,
      agentSpec,
      aiSpec,
      teamSpec,
      resourceGrantSpec,
      adminSpec,
      oidcTeamSyncSpec,
      oauthSpec,
      accountAuthenticationSpec,
      githubIntegrationSpec,
      giteaIntegrationSpec,
      telegramIntegrationSpec,
      slackIntegrationSpec,
      discordIntegrationSpec,
      genericWebhookIntegrationSpec,
    ]) {
      const group = registerFactoryGroup(spec);
      api.use(
        `${spec.prefix.replace("/api", "")}/*`,
        createWireDispatchMiddleware(group.matches, group.serve),
      );
    }
  }

  api.use("*", async (c, next) => {
    const path = c.req.path;
    if (path.startsWith("/api/mcp") || path.startsWith("/api/.well-known/")) {
      return next();
    }
    try {
      await authenticateApiRequest(c);
    } catch (error) {
      if (error instanceof HTTPException) {
        throw error;
      }
      console.error("API authentication failed:", error);
      throw new HTTPException(500, { message: "Internal Server Error" });
    }

    const windowId = c.req.header("X-Kaneo-Window-Id");
    const userId = c.get("userId");
    const apiKey = c.get("apiKey");
    const initiatorId =
      apiKey?.metadata?.type === "agent"
        ? `agent:${apiKey.id}`
        : windowId
          ? `${userId}:${windowId}`
          : userId;

    return eventContext.run({ initiatorId }, next);
  });

  const oauthApi = api.route("/oauth", oauth);
  const accountAuthenticationApi = api.route(
    "/account-authentication",
    accountAuthentication,
  );
  const adminApi = api.route("/admin", admin);
  const githubDelegationApi = api.route("/github-delegation", githubDelegation);
  const githubIntegrationApi = api.route(
    "/github-integration",
    githubIntegration,
  );

  const giteaIntegrationApi = api.route("/gitea-integration", giteaIntegration);
  const boardApi = api.route("/board", board);
  const projectApi = api.route("/project", project);
  const initiativeApi = api.route("/initiative", initiative);
  const taskApi = api.route("/task", task);
  const repoApi = api.route("/repo", repo);
  const resourceGrantApi = api.route("/resource-grant", resourceGrant);
  const oidcTeamSyncApi = api.route("/oidc-team-sync", oidcTeamSync);
  const teamApi = api.route("/team", team);
  const columnApi = api.route("/column", column);
  const activityApi = api.route("/activity", activity);
  const aiApi = api.route("/ai", ai);
  const commentApi = api.route("/comment", comment);
  const dataTableApi = api.route("/data-table", dataTable);
  const timeEntryApi = api.route("/time-entry", timeEntry);
  const userApi = api.route("/user", user);
  const flagApi = api.route("/flag", flag);
  const labelApi = api.route("/label", label);
  const milestoneApi = api.route("/milestone", milestone);
  const taskTemplateApi = api.route("/task-template", taskTemplate);
  const notificationApi = api.route("/notification", notification);
  const notificationPreferencesApi = api.route(
    "/notification-preferences",
    notificationPreferences,
  );
  const searchApi = api.route("/search", search);
  const genericWebhookIntegrationApi = api.route(
    "/generic-webhook-integration",
    genericWebhookIntegration,
  );
  const discordIntegrationApi = api.route(
    "/discord-integration",
    discordIntegration,
  );
  const slackIntegrationApi = api.route("/slack-integration", slackIntegration);
  const telegramIntegrationApi = api.route(
    "/telegram-integration",
    telegramIntegration,
  );
  const taskRelationApi = api.route("/task-relation", taskRelation);
  const externalLinkApi = api.route("/external-link", externalLink);
  const workflowRuleApi = api.route("/workflow-rule", workflowRule);
  const invitationApi = api.route("/invitation", invitation);
  const organizationApi = api.route("/organization", organization);
  const agentApi = api.route("/agent", agent);
  const organizationGithubApi = api.route(
    "/organization-github",
    organizationGithub,
  );

  app.route(
    "/",
    mcpWellKnownRoutes(
      (process.env.KANEO_API_URL || "http://localhost:1337").replace(
        /\/api\/?$/,
        "",
      ),
    ),
  );

  // User-scoped WebSocket endpoint — MUST be registered before /ws/:boardId
  // so the literal path "user" isn't consumed by the param route.
  api.get(
    "/ws/user",
    upgradeWebSocket(async (c) => {
      const userId = await authorizeUserSocket(c.req.raw);
      let conn: ReturnType<typeof addUserConnection> | null = null;

      return {
        onOpen(_evt, ws) {
          if (userId) {
            conn = addUserConnection(userId, ws);
          }
        },
        onMessage(evt) {
          try {
            const raw =
              typeof evt.data === "string"
                ? evt.data
                : evt.data instanceof ArrayBuffer
                  ? new TextDecoder().decode(evt.data)
                  : null;
            if (raw) {
              const msg = JSON.parse(raw) as { type?: string };
              if (msg?.type === "ping") {
                // keepalive — no-op
              }
            }
          } catch {
            // Ignore malformed messages
          }
        },
        onClose() {
          if (conn && userId) {
            removeUserConnection(userId, conn);
          }
        },
      };
    }),
  );

  api.get(
    "/ws/:boardId",
    upgradeWebSocket(async (c) => {
      const boardId = c.req.param("boardId");
      const { userId, initiatorId } = await authorizeBoardSocket(
        c.req.raw,
        boardId ?? "",
      );
      let conn: ReturnType<typeof addConnection> | null = null;

      return {
        onOpen(_evt, ws) {
          if (boardId) {
            conn = addConnection(boardId, ws, userId, initiatorId);
          }
        },
        onMessage(evt) {
          // Respond to client keepalive pings (sent every 30s to prevent
          // Cloudflare from closing idle connections at 100s timeout)
          try {
            const raw =
              typeof evt.data === "string"
                ? evt.data
                : evt.data instanceof ArrayBuffer
                  ? new TextDecoder().decode(evt.data)
                  : null;
            if (raw) {
              const msg = JSON.parse(raw) as { type?: string };
              if (msg?.type === "ping") {
                // No-op: receiving the ping is enough to satisfy Cloudflare.
                // A pong response is optional but helps confirm liveness.
              }
            }
          } catch {
            // Ignore malformed messages
          }
        },
        onClose() {
          if (conn && boardId) {
            removeConnection(boardId, conn);
          }
        },
      };
    }),
  );

  app.route("/api", api);

  return {
    app,
    api,
    activityApi,
    agentApi,
    aiApi,
    adminApi,
    githubIntegrationApi,
    giteaIntegrationApi,
    oidcTeamSyncApi,
    teamApi,
    columnApi,
    commentApi,
    dataTableApi,
    configApi,
    discordIntegrationApi,
    externalLinkApi,
    genericWebhookIntegrationApi,
    invitationApi,
    invitationPublicApi,
    flagApi,
    labelApi,
    milestoneApi,
    taskTemplateApi,
    notificationApi,
    notificationPreferencesApi,
    boardApi,
    projectApi,
    initiativeApi,
    publicBoardApi,
    publicTicketEmbedApi,
    repoApi,
    resourceGrantApi,
    searchApi,
    slackIntegrationApi,
    taskApi,
    taskRelationApi,
    telegramIntegrationApi,
    timeEntryApi,
    userApi,
    workflowRuleApi,
    organizationApi,
    organizationGithubApi,
    githubDelegationApi,
    accountAuthenticationApi,
    oauthApi,
  };
}

type LegacyApp = ReturnType<typeof createLegacyHonoApp>;

export type AppType =
  | LegacyApp["adminApi"]
  | LegacyApp["giteaIntegrationApi"]
  | LegacyApp["githubIntegrationApi"]
  | LegacyApp["oidcTeamSyncApi"]
  | LegacyApp["teamApi"]
  | LegacyApp["resourceGrantApi"]
  | LegacyApp["userApi"]
  | LegacyApp["agentApi"]
  | LegacyApp["configApi"]
  | LegacyApp["boardApi"]
  | LegacyApp["projectApi"]
  | LegacyApp["initiativeApi"]
  | LegacyApp["taskApi"]
  | LegacyApp["repoApi"]
  | LegacyApp["columnApi"]
  | LegacyApp["activityApi"]
  | LegacyApp["aiApi"]
  | LegacyApp["commentApi"]
  | LegacyApp["dataTableApi"]
  | LegacyApp["timeEntryApi"]
  | LegacyApp["flagApi"]
  | LegacyApp["labelApi"]
  | LegacyApp["milestoneApi"]
  | LegacyApp["notificationApi"]
  | LegacyApp["notificationPreferencesApi"]
  | LegacyApp["searchApi"]
  | LegacyApp["genericWebhookIntegrationApi"]
  | LegacyApp["discordIntegrationApi"]
  | LegacyApp["slackIntegrationApi"]
  | LegacyApp["telegramIntegrationApi"]
  | LegacyApp["taskRelationApi"]
  | LegacyApp["externalLinkApi"]
  | LegacyApp["workflowRuleApi"]
  | LegacyApp["invitationApi"]
  | LegacyApp["organizationApi"]
  | LegacyApp["publicBoardApi"]
  | LegacyApp["invitationPublicApi"]
  | LegacyApp["oauthApi"];
