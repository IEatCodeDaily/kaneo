import "./instrument";
// Loaded for their side effect: they register the activity and notification
// event handlers. Without them, task changes record no activity and notify nobody.
import "./activity/subscribers";
import "./notification/subscribers";

import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Session, User } from "better-auth/types";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Cause, Effect, Exit } from "effect";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import {
  describeRoute,
  openAPIRouteHandler,
  resolver,
  validator,
} from "hono-openapi";
import * as v from "valibot";
import accountAuthentication from "./account-authentication";
import activity from "./activity";
import admin from "./admin";
import agent from "./agent";
import ai from "./ai";
import { auth, crossSiteCookies, trustedOrigins } from "./auth";
import board from "./board";
import { getPublicBoard } from "./board/controllers/get-public-board";
import column from "./column";
import comment from "./comment";
import config from "./config";
import dataTable from "./data-table";
import { getPublicForm, submitPublicForm } from "./data-table/controllers";
import { reconcile as reconcileDataTables } from "./data-table/store";
import db, { getDatabase, schema } from "./database";
import { prepareDatabaseStartup } from "./database/prepare-database-startup";
import { waitForDatabase } from "./database/wait-for-database";
import discordIntegration from "./discord-integration";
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
import { drainEventHandlers, eventContext, shutdownEventBus } from "./events";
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
import getInstanceStatus from "./instance/controllers/get-instance-status";
import invitation from "./invitation";
import label from "./label";
import { startMapleMetrics } from "./maple-metrics";
import mcpRoutes, { mcpWellKnownRoutes } from "./mcp";
import { migrateColumns } from "./migrations/column-migration";
import milestone from "./milestone";
import notification from "./notification";
import notificationPreferences from "./notification-preferences";
import oauth from "./oauth";
import oidcTeamSync from "./oidc-team-sync";
import { handleAppError } from "./on-error";
import organization from "./organization";
import { getOrganizationAvatar } from "./organization/avatar";
import organizationGithub from "./organization-github";
import { handleOrganizationGithubInstallCallback } from "./organization-github/install-callback";
import { initializePlugins } from "./plugins";
import project from "./project";
import repo from "./repo";
import { getResourcePrivilege, privilegeAllows } from "./resource-access";
import resourceGrant from "./resource-grant";
import { initializeScheduler, shutdownScheduler } from "./scheduler";
import search from "./search";
import { withShutdownDeadline } from "./shutdown-deadline";
import slackIntegration from "./slack-integration";
import { getPrivateObject } from "./storage/s3";
import task from "./task";
import getPublicTicketEmbed from "./task/controllers/get-public-ticket-embed";
import taskRelation from "./task-relation";
import taskTemplate from "./task-template";
import team from "./team";
import getTeamAvatar from "./team/controllers/get-team-avatar";
import telegramIntegration from "./telegram-integration";
import timeEntry from "./time-entry";
import user from "./user";
import getAvatar from "./user/controllers/get-avatar";
import {
  authenticateApiRequest,
  resolveAssetBearerOrCookie,
} from "./utils/authenticate-api-request";
import { getInvitationDetails } from "./utils/check-registration-allowed";
import { crossSiteCookieGuard } from "./utils/cross-site-cookie-guard";
import { deferred } from "./utils/deferred";
import { migrateApiKeyReferenceId } from "./utils/migrate-apikey-reference-id";
import { migrateNotificationPreferencesSchema } from "./utils/migrate-notification-preferences-schema";
import { migrateOrganizationUserEmail } from "./utils/migrate-organization-user-email";
import { migrateSessionColumn } from "./utils/migrate-session-column";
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
import { seedDefaultOrganizationRoles } from "./utils/seed-default-organization-roles";
import {
  teamsLinkPreviewHandler,
  teamsMessagesHandler,
  teamsUnfurlConfigFromEnv,
} from "./utils/teams-unfurl";
import { validateOrganizationAccess } from "./utils/validate-organization-access";
import workflowRule from "./workflow-rule";
import {
  addConnection,
  addUserConnection,
  initializeWebSocketAdapter,
  removeConnection,
  removeUserConnection,
  shutdownWebSocketAdapter,
} from "./ws";
import { upgradeWebSocket, websocket } from "./ws/bun-adapter";
import { registerProjectSyncBroadcast } from "./ws/project-sync-broadcast";
import { registerRepoSyncBroadcast } from "./ws/repo-sync-broadcast";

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

const SAFE_INLINE_ASSET_TYPES = new Set([
  "image/apng",
  "image/avif",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

function buildContentDisposition(filename: string, inline: boolean) {
  const normalized = filename
    .normalize("NFC")
    .replace(/[\r\n"]/g, "")
    .trim();
  const safeFilename = normalized || "file";
  const asciiFallback =
    safeFilename
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\\/]/g, "-")
      .replace(/[^\x20-\x7E]+/g, "_")
      .replace(/\s+/g, " ")
      .trim() || "file";
  const encodedFilename = encodeURIComponent(safeFilename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  const disposition = inline ? "inline" : "attachment";
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedFilename}`;
}

export function createApp(options: { effectWireFaces?: boolean } = {}) {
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

  api.get("/health", (c) => {
    return c.json({ status: "ok" });
  });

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
    async (c) => {
      const status = await getInstanceStatus();
      return c.json(status);
    },
  );

  const publicBoardApi = api.get("/public-board/:id", async (c) => {
    const { id } = c.req.param();
    const board = await getPublicBoard(id);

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
  const publicTicketEmbedApi = api.get(
    "/public-ticket-embed/:id",
    async (c) => {
      const { id } = c.req.param();
      const ticket = await getPublicTicketEmbed(id);

      return c.json(ticket);
    },
  );

  /*
    Public data-table forms (nocodb-parity #10): anonymous create-only
    submissions through an unguessable slug, registered BEFORE the auth
    middleware like the other public routes. The controller 404s (never
    403s) for missing/revoked/flag-disabled so the slug space cannot be
    probed, and never returns stored rows.
  */
  api.get("/public-form/:slug", async (c) => {
    const { slug } = c.req.param();
    return c.json(await getPublicForm(slug));
  });
  api.post("/public-form/:slug", async (c) => {
    const { slug } = c.req.param();
    const raw = await c.req.text();
    // Trust boundary: anonymous endpoint, so the payload gets a hard cap
    // before any parsing.
    if (raw.length > 100_000)
      throw new HTTPException(413, { message: "Payload too large" });
    const { values } = v.parse(
      v.object({
        values: v.record(v.pipe(v.string(), v.maxLength(128)), v.unknown()),
      }),
      JSON.parse(raw),
    );
    return c.json(await submitPublicForm(slug, values));
  });

  // Teams link unfurling: Bot Framework calls this server-to-server (signed
  // JWT, no cookies), so it sits with the other pre-auth webhooks.
  const teamsUnfurlConfig = teamsUnfurlConfigFromEnv();
  if (teamsUnfurlConfig) {
    api.post("/teams/messages", teamsMessagesHandler(teamsUnfurlConfig));
    api.get("/teams/link-preview", teamsLinkPreviewHandler);
  }

  api.post("/repo/webhook/github", handleGithubWebhookRoute);
  // GitHub returns here as a browser navigation, before API auth middleware.
  // The handler revalidates the initiating Better Auth session and OAuth state.
  api.get("/github-delegation/callback", handleGitHubDelegationCallback);
  api.get(
    "/organization-github/install-callback",
    handleOrganizationGithubInstallCallback,
  );

  api.post("/repo/webhook/gitea", handleGiteaWebhookRoute);

  const invitationPublicApi = api.get("/invitation/public/:id", async (c) => {
    const { id } = c.req.param();
    const result = await getInvitationDetails(id);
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
    async (c) => {
      return auth.handler(c.req.raw);
    },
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
    validator("param", v.object({ id: v.string() })),
    async (c) => {
      const { id } = c.req.param();
      const [asset] = await db
        .select({
          id: schema.assetTable.id,
          objectKey: schema.assetTable.objectKey,
          mimeType: schema.assetTable.mimeType,
          filename: schema.assetTable.filename,
          organizationId: schema.assetTable.organizationId,
          boardId: schema.assetTable.boardId,
          repoId: schema.assetTable.repoId,
          isPublic: schema.boardTable.isPublic,
        })
        .from(schema.assetTable)
        .leftJoin(
          schema.boardTable,
          eq(schema.assetTable.boardId, schema.boardTable.id),
        )
        .where(eq(schema.assetTable.id, id))
        .limit(1);

      if (!asset) {
        throw new HTTPException(404, { message: "Asset not found" });
      }

      let userId = "";
      let apiKeyId: string | undefined;
      try {
        ({ userId, apiKeyId } = await resolveAssetBearerOrCookie(c));
      } catch (error) {
        if (!asset.repoId) throw error;
        // Repo media must be fetchable by GitHub's image proxy. The asset ID is
        // unguessable and the owning repo/organization still controls deletion.
      }

      if (userId) {
        await validateOrganizationAccess(
          userId,
          asset.organizationId,
          apiKeyId,
        );
        if (asset.boardId) {
          const privilege = await getResourcePrivilege({
            organizationId: asset.organizationId,
            resourceType: "board",
            resourceId: asset.boardId,
            userId,
          });
          if (!privilegeAllows(privilege, "view")) {
            throw new HTTPException(404, { message: "Asset not found" });
          }
        } else if (!asset.repoId) {
          throw new HTTPException(404, { message: "Asset not found" });
        }
      } else if (!asset.repoId && !asset.isPublic) {
        // Repository media is deliberately public-by-unguessable-URL so GitHub
        // can render it in issue/PR Markdown. Task assets retain board privacy.
        throw new HTTPException(401, { message: "Unauthorized" });
      }

      try {
        const object = await getPrivateObject(asset.objectKey);
        const storedContentType =
          (object.contentType || asset.mimeType)
            .toLowerCase()
            .split(";")[0]
            ?.trim() ?? "";
        const inline = SAFE_INLINE_ASSET_TYPES.has(storedContentType);

        return new Response(object.body as BodyInit, {
          headers: {
            "Cache-Control": asset.isPublic
              ? "public, max-age=300"
              : "private, max-age=120",
            "Content-Disposition": buildContentDisposition(
              asset.filename,
              inline,
            ),
            "Content-Length": object.contentLength?.toString() || "",
            "Content-Type": inline
              ? storedContentType
              : "application/octet-stream",
            "X-Content-Type-Options": "nosniff",
            ETag: object.etag || "",
            "Last-Modified": object.lastModified?.toUTCString() || "",
          },
        });
      } catch (error) {
        console.error("Failed to stream asset:", error);
        throw new HTTPException(404, { message: "Asset object not found" });
      }
    },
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
    validator("param", v.object({ id: v.string() })),
    async (c) => {
      const { id } = c.req.valid("param");
      const avatar = await getAvatar(id);

      if (!avatar) {
        throw new HTTPException(404, { message: "Avatar not found" });
      }

      const etag = `"${avatar.id}"`;
      if (c.req.header("If-None-Match") === etag) {
        return new Response(null, { status: 304, headers: { ETag: etag } });
      }

      return new Response(new Uint8Array(avatar.data) as BodyInit, {
        headers: {
          "Cache-Control": "public, max-age=31536000, immutable",
          "Content-Length": avatar.size.toString(),
          "Content-Type": avatar.mimeType,
          "X-Content-Type-Options": "nosniff",
          ETag: etag,
          "Last-Modified": avatar.updatedAt.toUTCString(),
        },
      });
    },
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
    validator("param", v.object({ id: v.string() })),
    async (c) => {
      const { id } = c.req.valid("param");
      const avatar = await getTeamAvatar(id);

      if (!avatar) {
        throw new HTTPException(404, { message: "Avatar not found" });
      }

      const etag = `"${avatar.id}"`;
      if (c.req.header("If-None-Match") === etag) {
        return new Response(null, { status: 304, headers: { ETag: etag } });
      }

      return new Response(new Uint8Array(avatar.data) as BodyInit, {
        headers: {
          "Cache-Control": "public, max-age=31536000, immutable",
          "Content-Length": avatar.size.toString(),
          "Content-Type": avatar.mimeType,
          "X-Content-Type-Options": "nosniff",
          ETag: etag,
          "Last-Modified": avatar.updatedAt.toUTCString(),
        },
      });
    },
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
    validator("param", v.object({ organizationId: v.string() })),
    async (c) => {
      const { organizationId } = c.req.valid("param");
      const avatar = await getOrganizationAvatar(organizationId);

      if (!avatar) {
        throw new HTTPException(404, { message: "Avatar not found" });
      }

      if (c.req.header("If-None-Match") === avatar.etag) {
        return new Response(null, {
          status: 304,
          headers: { ETag: avatar.etag },
        });
      }

      return new Response(new Uint8Array(avatar.bytes) as BodyInit, {
        headers: {
          "Cache-Control": "public, max-age=31536000, immutable",
          "Content-Length": avatar.bytes.length.toString(),
          "Content-Type": avatar.mimeType,
          "X-Content-Type-Options": "nosniff",
          ETag: avatar.etag,
        },
      });
    },
  );

  const configApi = api.route("/config", config);

  const honoOpenApiHandler = openAPIRouteHandler(api, {
    documentation: {
      openapi: "3.0.3",
      info: {
        title: "Kaneo API",
        version: "1.0.0",
        description:
          "Kaneo Board Management API - Manage boards, tasks, labels, and more",
      },
      servers: [
        {
          url: normalizeApiServerUrl(
            process.env.KANEO_API_URL || "https://cloud.kaneo.app",
          ),
          description: "Kaneo API Server",
        },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            description: "API key or session token (Bearer)",
          },
        },
      },
      security: [{ bearerAuth: [] }],
    },
  });

  api.get("/openapi", async (c) => {
    const maybeResponse = await honoOpenApiHandler(c, async () => {});
    const honoSpecResponse = maybeResponse ?? c.res;
    const honoSpec = (await honoSpecResponse.json()) as Record<string, unknown>;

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
                    mergeOpenApiSpecs(honoSpec, normalizedAuthSpec),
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
  const authDeviceQuerySchema = v.object({
    user_code: v.optional(v.string()),
    ui: v.optional(v.picklist(["1"])),
  });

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
    async (c) => {
      const { user_code: userCode, ui } = c.req.valid("query");
      const secFetchDest = c.req.header("Sec-Fetch-Dest");
      const forceUiRedirect = ui === "1";
      // Top-level browser tab / address bar (not `fetch()` / XHR from the SPA).
      // Optional `ui=1` forces redirect when Sec-Fetch-* headers are missing (e.g. some clients).
      if (forceUiRedirect || secFetchDest === "document") {
        const clientUrl = (
          process.env.KANEO_CLIENT_URL || "http://localhost:5173"
        ).replace(/\/$/, "");
        const deviceUrl = new URL(`${clientUrl}/device`);
        if (userCode) {
          deviceUrl.searchParams.set("user_code", userCode);
        }
        return c.redirect(deviceUrl.toString(), 302);
      }
      return auth.handler(c.req.raw);
    },
  );

  api.on(["POST", "GET", "PUT", "DELETE"], "/auth/*", async (c) => {
    const authHeader = c.req.header("Authorization");
    const apiKeyHeader = c.req.header("x-api-key");
    const bearerMatch = authHeader?.match(/^Bearer\s+(\S+)$/i);

    if (bearerMatch && !apiKeyHeader) {
      const session = await auth.api.getSession({
        headers: c.req.raw.headers,
      });

      // Preserve Better Auth bearer session tokens on auth routes.
      if (session?.session && session.user) {
        return auth.handler(c.req.raw);
      }

      const headers = new Headers(c.req.raw.headers);

      // Better Auth API key plugin validates from x-api-key by default.
      headers.set("x-api-key", bearerMatch[1]);

      return auth.handler(
        new Request(c.req.raw, {
          headers,
        }),
      );
    }

    return auth.handler(c.req.raw);
  });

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
      try {
        await authenticateApiRequest(c);
      } catch (error) {
        if (error instanceof HTTPException) {
          // Never log cookie values. Presence and names establish whether the
          // browser's authenticated upgrade reached the API with cookies at all.
          const cookieNames = (c.req.header("cookie") ?? "")
            .split(";")
            .map((part) => part.trim().split("=", 1)[0])
            .filter(Boolean);
          console.warn("WebSocket user auth rejected", {
            hasCookie: cookieNames.length > 0,
            cookieNames,
            origin: c.req.header("origin") ?? null,
            host: c.req.header("host") ?? null,
          });
          throw error;
        }
        console.error("API authentication failed:", error);
        throw new HTTPException(500, { message: "Internal Server Error" });
      }

      const userId = c.get("userId");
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

      try {
        await authenticateApiRequest(c);
      } catch (error) {
        if (error instanceof HTTPException) {
          throw error;
        }
        console.error("API authentication failed:", error);
        throw new HTTPException(500, { message: "Internal Server Error" });
      }

      const userId = c.get("userId");

      if (boardId) {
        const [board] = await db
          .select({ organizationId: schema.boardTable.organizationId })
          .from(schema.boardTable)
          .where(eq(schema.boardTable.id, boardId))
          .limit(1);

        if (!board) {
          throw new HTTPException(401, { message: "Unauthorized" });
        }

        await validateOrganizationAccess(userId, board.organizationId);
        const privilege = await getResourcePrivilege({
          organizationId: board.organizationId,
          resourceType: "board",
          resourceId: boardId,
          userId,
        });
        if (!privilegeAllows(privilege, "view")) {
          throw new HTTPException(404, { message: "Board not found" });
        }
      }

      const windowId = c.req.query("windowId");
      const initiatorId = windowId ? `${userId}:${windowId}` : userId;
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

export async function runStartupTasks() {
  const currentDir = dirname(fileURLToPath(import.meta.url));

  await prepareDatabaseStartup({
    waitForDatabase: () =>
      Effect.runPromise(
        waitForDatabase({
          query: async () => {
            await getDatabase().execute(sql`SELECT 1`);
          },
        }),
      ),
    runStartupMigrations: async () => {
      await migrateOrganizationUserEmail();
      await migrateSessionColumn();

      console.log("🔄 Migrating database...");
      await migrate(getDatabase(), {
        migrationsFolder: `${currentDir}/../drizzle`,
      });
      console.log("✅ Database migrated successfully!");
    },
  });

  // After Drizzle migrations: apikey table must exist so we can align columns
  // with Better Auth (reference_id + nullable user_id).
  await migrateApiKeyReferenceId();

  await migrateNotificationPreferencesSchema();
  // GitHub/Gitea are first-class Repos now; never recreate legacy board/task
  // integrations during startup.
  await migrateColumns();
  await seedDefaultOrganizationRoles();

  // Runtime DDL self-heal for the kaneo_tables schema (docs §9.2). Best-effort:
  // a corrupt dynamic table must not take the whole API offline.
  try {
    const reports = await reconcileDataTables();
    if (reports.length > 0) {
      console.log(`🔧 Reconciled ${reports.length} data table(s)`);
    }
  } catch (error) {
    console.error("⚠️ Data table reconcile failed:", error);
  }

  initializePlugins();
  initializeScheduler();
  await initializeWebSocketAdapter();
  await registerRepoSyncBroadcast();
  await registerProjectSyncBroadcast();
}

export function createServer(
  port = 1337,
  idleTimeout = 255,
  handler: (
    req: Request,
    server: Bun.Server<unknown>,
  ) => Response | Promise<Response> = app.fetch,
) {
  return Bun.serve({
    port,
    fetch(req, server) {
      // Bun applies idleTimeout to streaming bodies too; MCP streams SSE, so a
      // quiet stream must not be cut. (Same instance Hono hands to ws upgrades.)
      if (new URL(req.url).pathname.startsWith("/api/mcp")) {
        server.timeout(req, 0);
      }
      return handler(req, server);
    },
    websocket,
    // Bun closes a connection after 10s without traffic by default, which would
    // cut slow AI/MCP responses. 255s is Bun's maximum; Cloudflare caps at 100s.
    idleTimeout,
  });
}

// KANEO_API_PORT exists so tests can boot the real entry beside a busy 1337.
// (Not PORT: Bun's own auto-serve reads that.)
export async function startServer(
  port = Number(process.env.KANEO_API_PORT) || 1337,
) {
  try {
    await runStartupTasks();
  } catch (error) {
    console.error("❌ Database migration failed!", error);
    process.exit(1);
  }

  let shuttingDown = false;
  let activeRequests = 0;
  const requestsDrained = deferred<void>();
  const metrics = startMapleMetrics();
  const server = createServer(port, undefined, async (request, bunServer) => {
    if (shuttingDown)
      return new Response("Server shutting down", { status: 503 });
    activeRequests++;
    try {
      const response = await app.fetch(request, bunServer);
      if (!shuttingDown && response) metrics?.record(response.status);
      return response;
    } finally {
      activeRequests--;
      if (shuttingDown && activeRequests === 0) requestsDrained.resolve();
    }
  });
  console.log(
    `⚡ API is running at ${process.env.KANEO_API_URL || "http://localhost:1337"}`,
  );

  const gracefulShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log("🛑 Shutting down gracefully...");
    const result = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          // Finalizers run in reverse order, even after a cleanup rejects.
          if (metrics) {
            yield* Effect.addFinalizer(() =>
              Effect.promise(() => metrics.stop()),
            );
          }
          // Do not wait for open WebSockets to close on their own.
          yield* Effect.addFinalizer(() =>
            Effect.promise(() => server.stop(true)),
          );
          // Do not dispose of listeners/transports if there may still be
          // writers. The failed drain goes straight to forced close and exit.
          yield* Effect.promise(() =>
            withShutdownDeadline(
              async () => {
                const schedulerStopped = shutdownScheduler();
                if (activeRequests === 0) requestsDrained.resolve();
                await Promise.all([schedulerStopped, requestsDrained.promise]);
                await drainEventHandlers();
              },
              5_000,
              "API work drain timed out",
            ),
          );
          shutdownEventBus();
          yield* Effect.promise(shutdownWebSocketAdapter);
        }),
      ),
    );
    if (Exit.isFailure(result)) {
      console.error("API shutdown failed:", Cause.pretty(result.cause));
      process.exit(1);
    }
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void gracefulShutdown();
  });

  process.on("SIGINT", () => {
    void gracefulShutdown();
  });
}

const createdApp = createApp();
const {
  app,
  activityApi,
  agentApi,
  aiApi,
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
  notificationApi,
  notificationPreferencesApi,
  boardApi,
  projectApi,
  publicBoardApi,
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
  oauthApi,
} = createdApp;

// `import.meta.main` is Bun's own entrypoint check (undefined under vitest/Node).
if (import.meta.main) {
  void startServer();
}

export type AppType =
  | typeof createdApp.adminApi
  | typeof createdApp.giteaIntegrationApi
  | typeof createdApp.githubIntegrationApi
  | typeof createdApp.oidcTeamSyncApi
  | typeof createdApp.teamApi
  | typeof resourceGrantApi
  | typeof userApi
  | typeof agentApi
  | typeof configApi
  | typeof boardApi
  | typeof projectApi
  | typeof createdApp.initiativeApi
  | typeof taskApi
  | typeof repoApi
  | typeof columnApi
  | typeof activityApi
  | typeof aiApi
  | typeof commentApi
  | typeof dataTableApi
  | typeof timeEntryApi
  | typeof flagApi
  | typeof labelApi
  | typeof milestoneApi
  | typeof notificationApi
  | typeof notificationPreferencesApi
  | typeof searchApi
  | typeof genericWebhookIntegrationApi
  | typeof discordIntegrationApi
  | typeof slackIntegrationApi
  | typeof telegramIntegrationApi
  | typeof taskRelationApi
  | typeof externalLinkApi
  | typeof workflowRuleApi
  | typeof invitationApi
  | typeof organizationApi
  | typeof publicBoardApi
  | typeof invitationPublicApi
  | typeof oauthApi;
