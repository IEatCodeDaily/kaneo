/// <reference types="vite/client" />
import { beforeAll, describe, expect, it } from "vitest";
import { columnHttpApi } from "../../../apps/api/src/effect/http/column-group";
import type { GroupSpec } from "../../../apps/api/src/effect/http/group-factory";
import { labelHttpApi } from "../../../apps/api/src/effect/http/label-group";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { ensureTestDatabaseMigrated } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

// K4a: default configuration. Better Auth owns its catch-all; list only the
// explicit Kaneo auth routes. Configured Teams is exercised in its own suite.
const modules = import.meta.glob<Record<string, GroupSpec>>(
  "../../../apps/api/src/effect/http/group-specs-*.ts",
  { eager: true },
);
const factoryRoutes = Object.values(modules).flatMap((module) =>
  Object.values(module).flatMap(({ prefix, endpoints }) =>
    endpoints.map(
      ({ method, path }) => `${method} ${prefix}${path === "/" ? "" : path}`,
    ),
  ),
);
const handwrittenRoutes = [labelHttpApi, columnHttpApi].flatMap((api) =>
  Object.values(api.groups).flatMap((group) =>
    Object.values(group.endpoints).map(
      ({ method, path }) => `${method} ${path.replace(/\/$/, "")}`,
    ),
  ),
);

const edgeRoutes = [
  "GET /api/health",
  "GET /api/instance/status",
  "GET /api/config",
  "GET /api/openapi",
  "GET /api/public-board/:id",
  "GET /api/public-ticket-embed/:id",
  "GET /api/public-form/:slug",
  "POST /api/public-form/:slug",
  "GET /api/user/avatar/:id",
  "GET /api/team/avatar/:id",
  "GET /api/organization/avatar/:organizationId",
  "POST /api/repo/webhook/github",
  "POST /api/repo/webhook/gitea",
  "GET /api/github-delegation/callback",
  "GET /api/organization-github/install-callback",
  "GET /api/invitation/public/:id",
  "GET /api/auth/device",
  "GET /api/auth/get-session",
  "GET /api/mcp/authorize",
  "GET /api/mcp/authorize/request/:requestId",
  "POST /api/mcp/authorize/request/:requestId",
  "POST /api/mcp/register",
  "POST /api/mcp/token",
  "GET /api/.well-known/oauth-protected-resource/api/mcp",
  "GET /api/.well-known/oauth-authorization-server/api",
  "GET /.well-known/oauth-protected-resource/api/mcp",
  "GET /.well-known/oauth-authorization-server/api",
  "GET /api/asset/:id",
  "GET /api/ws/user",
  "GET /api/ws/:boardId",
  "GET /api/mcp",
  "POST /api/mcp",
  "DELETE /api/mcp",
  "PATCH /api/github-integration/board/:boardId",
  "PATCH /api/gitea-integration/board/:boardId",
  "POST /api/github-integration/import-issues",
  "POST /api/gitea-integration/import-issues",
  "POST /api/data-table/organization/:organizationId/:tableId/row-export",
  "GET /api/data-table/organization/:organizationId/:tableId/fields/:fieldId/link-options",
  "GET /api/data-table/organization/:organizationId/:tableId/rows/:rowId/links/:fieldId",
  "POST /api/data-table/organization/:organizationId/:tableId/rows/:rowId/links/:fieldId",
  "POST /api/data-table/organization/:organizationId/:tableId/rows/:rowId/links/:fieldId/new-row",
];
const allowlist = new Map([
  ["GET /api/health", "liveness probe"],
  [
    "GET /api/instance/status",
    "public setup status (hasUsers/hasAdmin) read before sign-in",
  ],
  ["GET /api/config", "client bootstrap settings read before sign-in"],
  ["GET /api/openapi", "public OpenAPI document"],
  [
    "GET /api/public-board/:id",
    "shareable public board link; handler 404s unknown ids",
  ],
  [
    "GET /api/public-ticket-embed/:id",
    "embeddable public ticket; handler 404s unknown ids",
  ],
  ["GET /api/public-form/:slug", "anonymous form display"],
  [
    "POST /api/public-form/:slug",
    "anonymous data-table form; controller 404s unknown slugs and caps the payload (K6)",
  ],
  [
    "GET /api/user/avatar/:id",
    "avatar <img> fetch carries no credentials; handler 404s unknown ids",
  ],
  [
    "GET /api/team/avatar/:id",
    "avatar <img> fetch carries no credentials; handler 404s unknown ids",
  ],
  [
    "GET /api/organization/avatar/:organizationId",
    "avatar <img> fetch carries no credentials; handler 404s unknown ids",
  ],
  [
    "POST /api/repo/webhook/github",
    "GitHub webhook: the HMAC signature is the credential (K5)",
  ],
  [
    "POST /api/repo/webhook/gitea",
    "Gitea webhook: the per-repo HMAC signature is the credential (K5)",
  ],
  [
    "GET /api/github-delegation/callback",
    "OAuth redirect target; the handler revalidates the initiating session and state (K6)",
  ],
  [
    "GET /api/organization-github/install-callback",
    "GitHub App install redirect target; the handler validates the signed state (K6)",
  ],
  [
    "GET /api/invitation/public/:id",
    "invitation acceptance page keyed by an unguessable id",
  ],
  ["GET /api/auth/device", "device verification page"],
  ["GET /api/auth/get-session", "returns null when anonymous"],
  [
    "GET /api/mcp/authorize",
    "MCP OAuth authorization endpoint; validates the query in-handler",
  ],
  [
    "GET /api/mcp/authorize/request/:requestId",
    "MCP consent display; keyed by an unguessable request id",
  ],
  [
    "POST /api/mcp/authorize/request/:requestId",
    "MCP consent decision; validates the session and request id in-handler",
  ],
  ["POST /api/mcp/register", "MCP dynamic client registration (RFC 7591)"],
  [
    "POST /api/mcp/token",
    "MCP OAuth token endpoint; validates grant type and code",
  ],
  [
    "GET /api/.well-known/oauth-protected-resource/api/mcp",
    "RFC 9728 discovery metadata",
  ],
  [
    "GET /api/.well-known/oauth-authorization-server/api",
    "RFC 8414 discovery metadata",
  ],
  [
    "GET /.well-known/oauth-protected-resource/api/mcp",
    "RFC 9728 discovery metadata (root mount)",
  ],
  [
    "GET /.well-known/oauth-authorization-server/api",
    "RFC 8414 discovery metadata (root mount)",
  ],
  [
    "GET /api/asset/:id",
    "asset handler authenticates itself (bearer/cookie, repo media anonymous); unknown id is 404 before auth (K4d)",
  ],
]);

describe("anonymous sweep: Effect groups and explicit edge routes", () => {
  const { app } = createApp();
  beforeAll(ensureTestDatabaseMigrated);

  // This finds a listed route that lost its sign-in check. It cannot tell that
  // a route is gone: an unknown /api path answers 401 as well.
  it("requires 401 on every listed method and path outside the exact allowlist", async () => {
    const expected = [...factoryRoutes, ...handwrittenRoutes, ...edgeRoutes];
    // A deleted group or shortened edge list must not silently reduce coverage.
    expect(
      new Set(expected).size,
      "Endpoints were added or removed. Check that each new one needs a sign-in, then update this number.",
    ).toBe(347);
    const swept: string[] = [];
    const leaked: string[] = [];
    for (const route of expected) {
      if (allowlist.has(route)) continue;
      const [method, path] = route.split(" ");
      const url = path.replace(
        /:[^/]+/g,
        "00000000-0000-4000-8000-000000000000",
      );
      const response = await app.request(url, { method });
      swept.push(route);
      if (response.status !== 401)
        leaked.push(`${route} -> ${response.status}`);
    }
    expect([...swept, ...allowlist.keys()].sort()).toEqual(expected.sort());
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
