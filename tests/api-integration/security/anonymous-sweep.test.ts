import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { ensureTestDatabaseMigrated } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * K4a — the anonymous sweep.
 *
 * Every route the app registers must answer 401 without credentials, unless it
 * is on the allowlist below with a written reason. The route list is read from
 * the app itself, so a new route that forgets authentication fails here without
 * anyone updating a hand-kept list.
 */

type RouteEntry = { method: string; path: string };
type AllowEntry = { method: string; path: string; reason: string };

const ALLOWLIST: AllowEntry[] = [
  { method: "*", path: "/api/health", reason: "liveness probe" },
  {
    method: "GET",
    path: "/api/instance/status",
    reason: "public setup status (hasUsers/hasAdmin) read before sign-in",
  },
  {
    method: "GET",
    path: "/api/config",
    reason: "client bootstrap settings read before sign-in",
  },
  { method: "GET", path: "/api/openapi", reason: "public OpenAPI document" },
  {
    method: "GET",
    path: "/api/public-board/:id",
    reason: "shareable public board link; handler 404s unknown ids",
  },
  {
    method: "GET",
    path: "/api/public-ticket-embed/:id",
    reason: "embeddable public ticket; handler 404s unknown ids",
  },
  {
    method: "*",
    path: "/api/public-form/:slug",
    reason:
      "anonymous data-table form; controller 404s unknown slugs and caps the payload (K6)",
  },
  {
    method: "GET",
    path: "/api/user/avatar/:id",
    reason:
      "avatar <img> fetch carries no credentials; handler 404s unknown ids",
  },
  {
    method: "GET",
    path: "/api/team/avatar/:id",
    reason:
      "avatar <img> fetch carries no credentials; handler 404s unknown ids",
  },
  {
    method: "GET",
    path: "/api/organization/avatar/:organizationId",
    reason:
      "avatar <img> fetch carries no credentials; handler 404s unknown ids",
  },
  {
    method: "POST",
    path: "/api/repo/webhook/github",
    reason: "GitHub webhook: the HMAC signature is the credential (K5)",
  },
  {
    method: "POST",
    path: "/api/repo/webhook/gitea",
    reason: "Gitea webhook: the per-repo HMAC signature is the credential (K5)",
  },
  {
    method: "GET",
    path: "/api/github-delegation/callback",
    reason:
      "OAuth redirect target; the handler revalidates the initiating session and state (K6)",
  },
  {
    method: "GET",
    path: "/api/organization-github/install-callback",
    reason:
      "GitHub App install redirect target; the handler validates the signed state (K6)",
  },
  {
    method: "GET",
    path: "/api/invitation/public/:id",
    reason: "invitation acceptance page keyed by an unguessable id",
  },
  {
    method: "*",
    path: "/api/auth/*",
    reason:
      "Better Auth endpoints (sign-in/up, session, OAuth/device callbacks) validate their own input",
  },
  {
    method: "GET",
    path: "/api/mcp/authorize",
    reason: "MCP OAuth authorization endpoint; validates the query in-handler",
  },
  {
    method: "GET",
    path: "/api/mcp/authorize/request/:requestId",
    reason: "MCP consent display; keyed by an unguessable request id",
  },
  {
    method: "POST",
    path: "/api/mcp/authorize/request/:requestId",
    reason:
      "MCP consent decision; validates the session and request id in-handler",
  },
  {
    method: "POST",
    path: "/api/mcp/register",
    reason: "MCP dynamic client registration (RFC 7591)",
  },
  {
    method: "POST",
    path: "/api/mcp/token",
    reason: "MCP OAuth token endpoint; validates grant type and code",
  },
  {
    method: "GET",
    path: "/api/.well-known/oauth-protected-resource/api/mcp",
    reason: "RFC 9728 discovery metadata",
  },
  {
    method: "GET",
    path: "/api/.well-known/oauth-authorization-server/api",
    reason: "RFC 8414 discovery metadata",
  },
  {
    method: "GET",
    path: "/.well-known/oauth-protected-resource/api/mcp",
    reason: "RFC 9728 discovery metadata (root mount)",
  },
  {
    method: "GET",
    path: "/.well-known/oauth-authorization-server/api",
    reason: "RFC 8414 discovery metadata (root mount)",
  },
  {
    method: "GET",
    path: "/api/asset/:id",
    reason:
      "asset handler authenticates itself (bearer/cookie, repo media anonymous); unknown id is 404 before auth (K4d)",
  },
];

function pathMatches(entryPath: string, routePath: string): boolean {
  if (entryPath.endsWith("/*")) {
    return routePath.startsWith(entryPath.slice(0, -1));
  }
  return entryPath === routePath;
}

function allowReason(method: string, path: string): string | undefined {
  return ALLOWLIST.find(
    (entry) =>
      (entry.method === "*" || entry.method === method) &&
      pathMatches(entry.path, path),
  )?.reason;
}

// Route parameters and wildcards get a concrete, non-existent value so the
// request reaches the handler instead of 404ing on path shape.
function concretePath(path: string): string {
  return path
    .split("/")
    .map((segment) => {
      if (segment.startsWith(":")) {
        return "00000000-0000-4000-8000-000000000000";
      }
      return segment === "*" ? "x" : segment;
    })
    .join("/");
}

type App = ReturnType<typeof createApp>["app"];

function registeredRoutes(app: App): RouteEntry[] {
  // The app's own route table. The C1 cutover owns keeping this reader in step
  // with whatever createApp() exposes; nothing else here knows about Hono.
  const routes =
    (app as unknown as { routes?: RouteEntry[] }).routes?.filter(
      (route) =>
        // "*" and "/*" are middleware catch-alls, not routes: an unmatched
        // request falls through to the 404, which is not a security answer.
        route.path !== "*" && route.path !== "/*" && route.method !== "HEAD",
    ) ?? [];
  const seen = new Set<string>();
  return routes.filter((route) => {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

describe("anonymous sweep: every registered route refuses without credentials", () => {
  const { app } = createApp();
  const routes = registeredRoutes(app);

  beforeAll(async () => {
    await ensureTestDatabaseMigrated();
  });

  it("derives a real route table from the app", () => {
    expect(routes.length).toBeGreaterThan(100);
    expect(routes.some((r) => r.path === "/api/board")).toBe(true);
    expect(routes.some((r) => r.path === "/api/mcp")).toBe(true);
  });

  it("has no stale allowlist entry", () => {
    const stale = ALLOWLIST.filter(
      (entry) =>
        !routes.some(
          (route) =>
            (entry.method === "*" ||
              entry.method ===
                (route.method === "ALL" ? "POST" : route.method)) &&
            pathMatches(entry.path, route.path),
        ),
    );
    expect(stale).toEqual([]);
  });

  it("answers 401 on every route that is not allowlisted", async () => {
    const leaked: string[] = [];
    let checked = 0;

    for (const route of routes) {
      const method = route.method === "ALL" ? "POST" : route.method;
      if (allowReason(method, route.path)) continue;
      checked++;
      const response = await app.request(concretePath(route.path), { method });
      if (response.status !== 401) {
        leaked.push(`${method} ${route.path} -> ${response.status}`);
      }
    }

    expect(checked).toBeGreaterThan(100);
    expect(leaked).toEqual([]);
  });

  it("lets the matching authenticated request through (the fixture is not broken)", async () => {
    const { user, organization } = await createOrganizationMember();
    mockAuthenticatedSession(user);
    const response = await app.request(
      `/api/board?organizationId=${organization.id}`,
    );
    expect(response.status).toBe(200);

    mockAnonymousSession();
    const anonymous = await app.request(
      `/api/board?organizationId=${organization.id}`,
    );
    expect(anonymous.status).toBe(401);
  });
});
