import { describe, expect, it } from "vitest";
import { edgeRoutes } from "../../../apps/api/src/app-fetch";
import { createLegacyHonoApp } from "../../../apps/api/src/legacy-hono-app";
import { effectRoutes } from "../helpers/effect-routes";

/**
 * C1a pin 13: no route is forgotten. Every method and path the Hono app
 * registers is either an Effect group route (effectRoutes) or in the edge
 * table of app-fetch.ts. Hono stores middleware under the method `ALL`, also
 * on concrete paths, so every `ALL` entry is skipped except `/api/mcp`, the
 * only `.all()` route.
 */
describe("API integration: C1a pin 13 (route census)", () => {
  it("every Hono route is in effectRoutes or the edge table", () => {
    const { app } = createLegacyHonoApp({ effectWireFaces: false });

    const edge = edgeRoutes().map(
      (route) => `${route.method === "*" ? "ALL" : route.method} ${route.path}`,
    );
    // The websocket routes are in no table: the /api branch of app-fetch calls
    // upgradeSocket for them after authentication. server.test.ts covers them.
    const upgraded = ["GET /api/ws/user", "GET /api/ws/:boardId"];
    const known = new Set([...effectRoutes, ...edge, ...upgraded]);

    const honoRoutes = app.routes
      .filter((route) => route.method !== "ALL" || route.path === "/api/mcp")
      .map((route) => `${route.method} ${route.path}`);

    expect(honoRoutes.filter((route) => !known.has(route))).toEqual([]);
  });
});
