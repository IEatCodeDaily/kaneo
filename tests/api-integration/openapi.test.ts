import { writeFile } from "node:fs/promises";
import { generateSpecs } from "hono-openapi";
import { beforeAll, describe, expect, it } from "vitest";
import { auth } from "../../apps/api/src/auth";
import { createApp } from "../../apps/api/src/index";
import frozen from "../../apps/api/src/openapi/kaneo-paths.json";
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
} from "../../apps/api/src/utils/openapi-spec";
import { ensureTestDatabaseMigrated } from "./helpers/database";
import { effectRoutes } from "./helpers/effect-routes";

describe("API integration: openapi", () => {
  beforeAll(ensureTestDatabaseMigrated);

  // Temporary migration oracle: remove this comparison with Hono (D1).
  it("matches the raw and merged Hono documents", async () => {
    const { app, api } = createApp();
    const generated = await generateSpecs(api, {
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
    // The old handler round-tripped through c.json before the merge.
    const live = JSON.parse(JSON.stringify(generated));
    const { servers: _servers, ...snapshot } = live;
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: local refresh only, outside Turbo
    if (process.env.UPDATE_KANEO_PATHS === "1") {
      await writeFile(
        "src/openapi/kaneo-paths.json",
        JSON.stringify(snapshot, null, "\t"),
      );
      return; // `frozen` still holds the old file; run again to compare
    }
    expect(
      frozen,
      "From apps/api run UPDATE_KANEO_PATHS=1 bunx vitest run --config vitest.integration.config.ts openapi.test.ts then bun run biome format --write src/openapi/kaneo-paths.json",
    ).toEqual(snapshot);

    const authSpec = normalizeOrganizationAuthOperations(
      await auth.api.generateOpenAPISchema(),
    );
    const expected = mergeOpenApiSpecs(live, authSpec);
    normalizeMalformedPropertySchemas(expected);
    normalizeEmptyRequiredArrays(expected);
    normalizeEmptyAndEnumSchemas(expected);
    normalizeNullableSchemasForOpenApi30(expected);
    markOptionalSchemaFieldsNullable(expected);
    dedupeOperationIds(expected);
    ensureOperationSummaries(expected);
    const response = await app.request("/api/openapi");
    expect(await response.json()).toEqual(JSON.parse(JSON.stringify(expected)));
  });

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
    // Still served by Hono only, which the comparison above proves. Moving one
    // to Effect fails here until it leaves this list, which must be empty
    // before Hono goes.
    const honoOnly = new Set([
      "PATCH /api/github-integration/board/{}",
      "POST /api/github-integration/import-issues",
      "PATCH /api/gitea-integration/board/{}",
      "POST /api/gitea-integration/import-issues",
      "POST /api/data-table/organization/{}/{}/row-export",
      "GET /api/data-table/organization/{}/{}/fields/{}/link-options",
      "GET /api/data-table/organization/{}/{}/rows/{}/links/{}",
      "POST /api/data-table/organization/{}/{}/rows/{}/links/{}",
      "POST /api/data-table/organization/{}/{}/rows/{}/links/{}/new-row",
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
        const face = honoOnly.delete(route) ? null : "effect";
        expect.soft(res.headers.get("x-kaneo-face"), route).toBe(face);
        expect.soft(effect.has(route), route).toBe(face === "effect");
      }
    }
    expect([...edge.keys(), ...honoOnly]).toEqual([]);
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
    expect(payload.info?.title).toBe("Kaneo API");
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
