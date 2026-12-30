import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../apps/api/src/index";
import frozen from "../../apps/api/src/openapi/kaneo-paths.json";
import { ensureTestDatabaseMigrated } from "./helpers/database";
import { effectRoutes } from "./helpers/effect-routes";

describe("API integration: openapi", () => {
  beforeAll(ensureTestDatabaseMigrated);

  // The frozen document (kaneo-paths.json) is the record of what the Hono
  // app served; the oracle that regenerated it went with the app (D1).
  it("returns identical documents without mutating the source", async () => {
    const { app } = createApp();
    const before = structuredClone(frozen);
    const first = await app.request("/api/openapi");
    const second = await app.request("/api/openapi");
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect(frozen).toEqual(before);
  });

  it("serves every documented Kaneo route", async () => {
    const { app } = createApp();
    // Compared by name: `/task/my-tasks` would also be answered by `/task/:id`.
    const effect = new Set(
      effectRoutes.map((route) => route.replace(/:[^/]+/g, "{}")),
    );
    // Routes outside the Effect groups, each with an answer an unknown path
    // (401) does not give.
    const edge = new Map<string, [number, string?]>([
      ["GET /api/config", [200]],
      ["GET /api/instance/status", [200]],
      ["GET /api/auth/get-session", [200]],
      ["GET /api/auth/device", [302]],
      ["GET /api/asset/{}", [404, "Asset not found"]],
      ["GET /api/user/avatar/{}", [404, "Avatar not found"]],
      ["GET /api/team/avatar/{}", [404, "Avatar not found"]],
      ["GET /api/organization/avatar/{}", [404, "Avatar not found"]],
      ["POST /api/mcp/register", [400]],
      ["GET /api/mcp/authorize", [400]],
      [
        "GET /api/mcp/authorize/request/{}",
        [404, '{"error":"invalid_or_expired_request"}'],
      ],
      ["POST /api/mcp/authorize/request/{}", [400]],
    ]);
    for (const [path, operations] of Object.entries(frozen.paths)) {
      for (const verb of Object.keys(operations)) {
        const method = verb.toUpperCase();
        const route = `${method} /api${path.replace(/\{[^}]+\}/g, "{}")}`;
        const url = `/api${path.replace(/\{[^}]+\}/g, "openapi-probe")}`;
        // Anonymous, so private handlers refuse before doing any work.
        const res = await app.request(
          path === "/auth/device" ? `${url}?ui=1` : url,
          {
            method,
            headers: { "Content-Type": "application/json" },
            body: method === "GET" ? undefined : "{}",
          },
        );
        const [status, body] = edge.get(route) ?? [401];
        expect.soft(res.status, route).toBe(status);
        if (body) expect.soft(await res.text(), route).toBe(body);
        if (edge.delete(route)) continue;
        // Every documented route is served by the Effect face; a route that
        // is still Hono-only fails here.
        expect.soft(res.headers.get("x-kaneo-face"), route).toBe("effect");
        expect.soft(effect.has(route), route).toBe(true);
      }
    }
    expect([...edge.keys()]).toEqual([]);
  });

  it("serves a merged OpenAPI document", async () => {
    const { app } = createApp();

    const response = await app.request("/api/openapi");

    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      openapi: string;
      info?: { title?: string };
      paths?: Record<string, unknown>;
      components?: {
        securitySchemes?: Record<string, unknown>;
      };
    };

    expect(payload.openapi).toBe("3.0.3");
    expect(payload.info?.title).toBe("Stellarc API");
    expect(payload.paths?.["/config"]).toBeTruthy();
    expect(
      Object.keys(payload.paths || {}).some((path) =>
        path.startsWith("/auth/"),
      ),
    ).toBe(true);
    expect(payload.components?.securitySchemes).toMatchObject({
      bearerAuth: expect.any(Object),
    });
  });

  it("documents the flat ranked search result contract", async () => {
    const { app } = createApp();

    const response = await app.request("/api/openapi");
    type JsonSchema = {
      type?: string;
      properties?: Record<string, JsonSchema>;
      items?: JsonSchema;
    };
    const payload = (await response.json()) as {
      paths?: Record<
        string,
        {
          get?: {
            responses?: Record<
              string,
              { content?: Record<string, { schema?: JsonSchema }> }
            >;
          };
        }
      >;
    };
    const schema =
      payload.paths?.["/search"]?.get?.responses?.["200"]?.content?.[
        "application/json"
      ]?.schema;

    expect(schema?.properties?.results?.type).toBe("array");
    expect(schema?.properties?.totalCount?.type).toBe("number");
    expect(schema?.properties?.searchQuery?.type).toBe("string");
    expect(
      schema?.properties?.results?.items?.properties?.reference?.type,
    ).toBe("string");
    expect(schema?.properties?.results?.items?.properties?.context?.type).toBe(
      "string",
    );
  });
});
