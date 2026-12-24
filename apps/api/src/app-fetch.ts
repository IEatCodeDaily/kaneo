import { HTTPException } from "hono/http-exception";
import { crossSiteCookies, trustedOrigins } from "./auth";
import { getPublicBoardHandler } from "./board/controllers/get-public-board";
import { getConfig } from "./config";
import {
  getPublicFormHandler,
  submitPublicFormHandler,
} from "./data-table/controllers";
import { getAssetHandler } from "./edge/asset";
import {
  authDeviceHandler,
  authWildcardHandler,
  getSessionHandler,
} from "./edge/auth";
import { healthHandler } from "./edge/health";
import { openApiDocument } from "./edge/openapi";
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
import { checkedHandler } from "./effect/http/contract-guard";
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
import { navLayoutSpec } from "./effect/http/group-specs-d1-nav-layout";
import { savedSearchSpec } from "./effect/http/group-specs-d1-saved-search";
import {
  columnWireHandler,
  isCancelled,
  labelWireHandler,
  matchesColumnRoute,
  matchesLabelRoute,
  registerFactoryGroup,
} from "./effect/http/serve";
import {
  tryDecode,
  wireJson,
  wireNotFound,
  wireText,
} from "./effect/http/wire";
import { handleGiteaWebhookRoute } from "./gitea-integration";
import { handleGitHubDelegationCallback } from "./github-delegation";
import { handleGithubWebhookRoute } from "./github-integration";
import { getInstanceStatusHandler } from "./instance/controllers/get-instance-status";
import { getInvitationDetailsHandler } from "./invitation/controllers/get-invitation-details";
import {
  beginMcpAuthorizationHandler,
  decideMcpAuthorizationHandler,
  exchangeMcpTokenHandler,
  getMcpAuthorizationRequestHandler,
  mcpHandler,
  oauthAuthorizationServerHandler,
  oauthProtectedResourceHandler,
  registerMcpClientHandler,
} from "./mcp";
import { handleAppError } from "./on-error";
import { getOrganizationAvatarHandler } from "./organization/avatar";
import { handleOrganizationGithubInstallCallback } from "./organization-github/install-callback";
import { getPublicTicketEmbedHandler } from "./task/controllers/get-public-ticket-embed";
import { getTeamAvatarHandler } from "./team/controllers/get-team-avatar";
import { getUserAvatarHandler } from "./user/controllers/get-avatar";
import { authenticateRequest } from "./utils/authenticate-api-request";
import {
  isBlockedCrossSiteRequest,
  trustedOriginsOf,
} from "./utils/cross-site-cookie-guard";
import {
  teamsLinkPreviewHandler,
  teamsMessagesHandler,
  teamsUnfurlConfigFromEnv,
} from "./utils/teams-unfurl";
import { upgradeSocket } from "./ws/upgrade";

/*
  The plain fetch path that serves the Stellarc API since C1b. The Hono app it
  replaced is gone (D1); the wire-parity suites and the frozen OpenAPI document
  are the record of what it answered.

  Every answer here is meant to be byte-identical to the Hono app today:
  - CORS runs first on every request and answers preflights before the
    cross-site cookie guard sees them.
  - HEAD is dispatched as GET: a group face sees a GET clone, everything else
    gets the original request, and the body is dropped at the end.
  - Paths outside the edge table are matched against the Effect faces with
    the RAW pathname (no percent-decoding): a face answers with the same
    matcher the Hono wire middleware uses, and a miss goes through the same
    authentication gate the Hono chain applies to unknown /api paths.
*/

export type Dispatch = (
  request: Request,
  server?: Bun.Server<unknown>,
) => Promise<Response>;

type Group = {
  matches: (request: Request) => boolean;
  serve: (request: Request) => Promise<Response>;
};

type EdgeRoute = {
  readonly method: string;
  readonly path: string;
  readonly handle: (
    request: Request,
    params: Record<string, string>,
  ) => Response | Promise<Response>;
};

const edge = (
  method: string,
  path: string,
  handle: EdgeRoute["handle"],
): EdgeRoute => ({ method, path, handle });

/*
  Hono's route patterns: `:name` matches one non-empty segment and `*` at the
  end matches nothing or anything (TAIL_WILDCARD_REG_EXP_STR = "(?:|/.*)").
*/
const edgePattern = (path: string): RegExp => {
  const wildcard = path.endsWith("/*");
  const body = (wildcard ? path.slice(0, -2) : path)
    .split("/")
    .map((segment) =>
      segment.startsWith(":")
        ? `(?<${segment.slice(1)}>[^/]+)`
        : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${body}${wildcard ? "(?:|/.*)" : ""}$`);
};

/* Like Hono: a malformed escape stays as it is, the valid ones around it are
   decoded. */
const decodeParam = (value: string): string =>
  tryDecode(value, decodeURIComponent);

const decodeParams = (
  groups: Record<string, string> | undefined,
): Record<string, string> => {
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(groups ?? {})) {
    params[key] = decodeParam(value);
  }
  return params;
};

/* Hono matches routes against the decodeURI'd path; a malformed escape is a
   miss (and therefore an authenticated 404), never a 500. */
const isWellFormed = (pathname: string): boolean => {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
};

const CORS_EXPOSE_HEADERS =
  "electric-handle,electric-offset,electric-cursor,electric-schema";

type CorsPolicy = {
  preflight(request: Request): Response;
  apply(request: Request, response: Response): Response;
};

/* Same policy as the `cors()` middleware in index.ts, spelled out so the
   header bytes stay identical. */
const corsPolicyFromEnv = (): CorsPolicy => {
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
  const allowedOrigin = (origin: string): string | null => {
    if (!corsOrigins) return reflectUnconfiguredOrigins ? origin || "*" : null;
    if (!origin) return null;
    return corsOrigins.includes(origin) ? origin : null;
  };
  return {
    preflight(request) {
      const headers = new Headers();
      const origin = allowedOrigin(request.headers.get("origin") ?? "");
      if (origin) headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Access-Control-Allow-Credentials", "true");
      headers.set("Access-Control-Expose-Headers", CORS_EXPOSE_HEADERS);
      headers.set("Vary", "Origin");
      headers.set(
        "Access-Control-Allow-Methods",
        "GET,HEAD,PUT,POST,DELETE,PATCH",
      );
      const requestedHeaders = request.headers.get(
        "Access-Control-Request-Headers",
      );
      if (requestedHeaders) {
        headers.set(
          "Access-Control-Allow-Headers",
          requestedHeaders.split(/\s*,\s*/).join(","),
        );
        headers.append("Vary", "Access-Control-Request-Headers");
      }
      return new Response(null, {
        status: 204,
        statusText: "No Content",
        headers,
      });
    },
    apply(request, response) {
      const withCors = new Response(response.body, response);
      const origin = allowedOrigin(request.headers.get("origin") ?? "");
      if (origin) withCors.headers.set("Access-Control-Allow-Origin", origin);
      withCors.headers.set("Access-Control-Allow-Credentials", "true");
      withCors.headers.set(
        "Access-Control-Expose-Headers",
        CORS_EXPOSE_HEADERS,
      );
      withCors.headers.append("Vary", "Origin");
      return withCors;
    },
  };
};

/*
  The edge table: every route the Hono app answers without a group face or a
  group router, in Hono's registration order. Sockets (/api/ws/*) are not
  here: they sit behind the authentication gate, in createDispatch.
*/
export const edgeRoutes = (): EdgeRoute[] => {
  const routes: EdgeRoute[] = [
    edge("GET", "/api/health", () => healthHandler()),
    edge("GET", "/api/instance/status", () => getInstanceStatusHandler()),
    edge("GET", "/api/public-board/:id", async (_request, params) =>
      wireJson(
        await checkedHandler<"GET", "/public-board/:id">()(
          getPublicBoardHandler,
        )(params),
      ),
    ),
    edge("GET", "/api/public-ticket-embed/:id", (_request, params) =>
      getPublicTicketEmbedHandler(params),
    ),
    edge("GET", "/api/public-form/:slug", (_request, params) =>
      getPublicFormHandler(params),
    ),
    edge("POST", "/api/public-form/:slug", (request, params) =>
      submitPublicFormHandler(request, params),
    ),
  ];

  // Teams link unfurling: Bot Framework calls this server-to-server (signed
  // JWT, no cookies), so it sits with the other pre-auth webhooks.
  const teamsUnfurlConfig = teamsUnfurlConfigFromEnv();
  if (teamsUnfurlConfig) {
    const teamsMessages = teamsMessagesHandler(teamsUnfurlConfig);
    routes.push(
      edge("POST", "/api/teams/messages", (request) => teamsMessages(request)),
      edge("GET", "/api/teams/link-preview", (request) =>
        teamsLinkPreviewHandler(request),
      ),
    );
  }

  routes.push(
    edge("POST", "/api/repo/webhook/github", (request) =>
      handleGithubWebhookRoute(request),
    ),
    edge("GET", "/api/github-delegation/callback", (request) =>
      handleGitHubDelegationCallback(request),
    ),
    edge("GET", "/api/organization-github/install-callback", (request) =>
      handleOrganizationGithubInstallCallback(request),
    ),
    edge("POST", "/api/repo/webhook/gitea", (request) =>
      handleGiteaWebhookRoute(request),
    ),
    edge("GET", "/api/invitation/public/:id", async (_request, params) =>
      wireJson(
        await checkedHandler<"GET", "/invitation/public/:id">()(
          getInvitationDetailsHandler,
        )(params),
      ),
    ),
    edge("GET", "/api/auth/get-session", (request) =>
      getSessionHandler(request),
    ),
    edge("GET", "/api/asset/:id", (request, params) =>
      getAssetHandler(request, params),
    ),
    edge("GET", "/api/user/avatar/:id", (request, params) =>
      getUserAvatarHandler(request, params),
    ),
    edge("GET", "/api/team/avatar/:id", (request, params) =>
      getTeamAvatarHandler(request, params),
    ),
    edge("GET", "/api/organization/avatar/:organizationId", (request, params) =>
      getOrganizationAvatarHandler(request, params),
    ),
    edge("GET", "/api/config", () =>
      wireJson(checkedHandler<"GET", "/config">()(getConfig)()),
    ),
    edge("GET", "/api/openapi", async () => wireJson(await openApiDocument())),
    edge("GET", "/api/auth/device", (request) => authDeviceHandler(request)),
    edge("POST", "/api/auth/*", (request) => authWildcardHandler(request)),
    edge("GET", "/api/auth/*", (request) => authWildcardHandler(request)),
    edge("PUT", "/api/auth/*", (request) => authWildcardHandler(request)),
    edge("DELETE", "/api/auth/*", (request) => authWildcardHandler(request)),
  );

  // MCP: the bases stay as they are — mcp/index.ts computes its own apiUrl
  // under /api, the root pair uses the value index.ts passed it.
  const base = (process.env.KANEO_API_URL || "http://localhost:1337").replace(
    /\/api\/?$/,
    "",
  );
  const protectedResource = oauthProtectedResourceHandler(base);
  const authorizationServer = oauthAuthorizationServerHandler(base);
  routes.push(
    edge("POST", "/api/mcp/register", (request) =>
      registerMcpClientHandler(request),
    ),
    edge("GET", "/api/mcp/authorize", (request) =>
      beginMcpAuthorizationHandler(request),
    ),
    edge("GET", "/api/mcp/authorize/request/:requestId", (_request, params) =>
      getMcpAuthorizationRequestHandler(params),
    ),
    edge("POST", "/api/mcp/authorize/request/:requestId", (request, params) =>
      decideMcpAuthorizationHandler(request, params),
    ),
    edge("POST", "/api/mcp/token", (request) =>
      exchangeMcpTokenHandler(request),
    ),
    edge("GET", "/api/.well-known/oauth-protected-resource/api/mcp", () =>
      protectedResource(),
    ),
    edge("GET", "/api/.well-known/oauth-authorization-server/api", () =>
      authorizationServer(),
    ),
    edge("*", "/api/mcp", (request) => mcpHandler(request)),
    edge("GET", "/.well-known/oauth-protected-resource/api/mcp", () =>
      protectedResource(),
    ),
    edge("GET", "/.well-known/oauth-authorization-server/api", () =>
      authorizationServer(),
    ),
  );
  return routes;
};

/* The Effect HttpApi faces, in the order index.ts registers them. */
const buildGroups = (): Group[] => {
  const groups: Group[] = [
    { matches: matchesLabelRoute, serve: labelWireHandler },
    { matches: matchesColumnRoute, serve: columnWireHandler },
  ];
  for (const spec of [
    workflowRuleSpec,
    milestoneSpec,
    commentSpec,
    taskTemplateSpec,
    externalLinkSpec,
    searchSpec,
    savedSearchSpec,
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
    navLayoutSpec,
    githubIntegrationSpec,
    giteaIntegrationSpec,
    telegramIntegrationSpec,
    slackIntegrationSpec,
    discordIntegrationSpec,
    genericWebhookIntegrationSpec,
  ]) {
    groups.push(registerFactoryGroup(spec));
  }
  return groups;
};

/*
  A face either answers with its own response (marked with x-kaneo-face, or a
  499 when the browser cancelled) or throws; there is no fall-through to the
  Hono router in the new path. Any failure is answered by handleAppError with
  the same bytes Hono would send.
*/
export const serveGroup = async (
  group: Group,
  request: Request,
): Promise<Response> => {
  let thrown: unknown;
  try {
    const response = await group.serve(request);
    if (response.headers.get("x-kaneo-face") || isCancelled(request, response))
      return response;
  } catch (error) {
    thrown = error;
  }
  console.error("Effect HttpApi face failed:", thrown ?? "unmarked response");
  return handleAppError(
    thrown ?? new Error("Effect HttpApi face failed before a face response"),
  );
};

/* The same gate the Hono `api.use("*")` middleware applies to unknown /api
   paths: an anonymous request is 401 even when nothing would answer it. */
const authenticateMiss = async (request: Request): Promise<void> => {
  try {
    await authenticateRequest(request);
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    console.error("API authentication failed:", error);
    throw new HTTPException(500, { message: "Internal Server Error" });
  }
};

function createDispatch(): Dispatch {
  const routes = edgeRoutes().map((route) => ({
    ...route,
    pattern: edgePattern(route.path),
  }));
  const groups = buildGroups();

  return async (request, server) => {
    const { pathname } = new URL(request.url);
    const method = request.method === "HEAD" ? "GET" : request.method;

    for (const route of routes) {
      if (route.method !== "*" && route.method !== method) continue;
      const match = route.pattern.exec(pathname);
      if (match) return route.handle(request, decodeParams(match.groups));
    }

    // Group faces parse the request themselves (body and query), so HEAD
    // becomes a GET clone, keeping the signal.
    const read =
      request.method === "HEAD"
        ? new Request(request, { method: "GET" })
        : request;
    const group = isWellFormed(pathname)
      ? groups.find((candidate) => candidate.matches(read))
      : undefined;
    if (group) return serveGroup(group, read);

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      if (
        !pathname.startsWith("/api/mcp") &&
        !pathname.startsWith("/api/.well-known/")
      ) {
        await authenticateMiss(request);
      }
      const socket =
        method === "GET" ? /^\/api\/ws\/([^/]+)$/.exec(pathname) : null;
      if (socket?.[1] !== undefined) {
        const answer = await upgradeSocket(
          request,
          decodeParam(socket[1]),
          server,
        );
        if (answer) return answer;
      }
    }

    return wireNotFound();
  };
}

/*
  CORS and the cross-site cookie guard wrap the dispatch, in the order the
  Hono app applies them: a preflight is answered before the guard, and a
  guard refusal is 403 "Forbidden" with the CORS headers on it.
*/
export const createFetch = (
  dispatch: Dispatch = createDispatch(),
): Dispatch => {
  const cors = corsPolicyFromEnv();
  const guardOrigins = crossSiteCookies
    ? trustedOriginsOf(trustedOrigins)
    : [];
  return async (request, server) => {
    if (request.method === "OPTIONS") return cors.preflight(request);
    let response: Response;
    try {
      const { pathname } = new URL(request.url);
      const blocked =
        crossSiteCookies &&
        isBlockedCrossSiteRequest(
          {
            method: request.method,
            path: pathname,
            cookie: request.headers.get("cookie") ?? undefined,
            origin: request.headers.get("origin") ?? undefined,
            secFetchSite: request.headers.get("sec-fetch-site") ?? undefined,
            secFetchMode: request.headers.get("sec-fetch-mode") ?? undefined,
          },
          guardOrigins,
        );
      response = blocked
        ? wireText("Forbidden", 403)
        : await dispatch(request, server);
    } catch (error) {
      response = handleAppError(error);
    }
    const withCors = cors.apply(request, response);
    return request.method === "HEAD" ? new Response(null, withCors) : withCors;
  };
};
