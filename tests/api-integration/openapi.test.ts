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

  it("serves every documented method and path", async () => {
    const { app } = createApp();
    const response = await app.request("/api/openapi");
    const { paths } = (await response.json()) as {
      paths: Record<string, object>;
    };
    // Probe anonymously: private handlers reject before doing any work. An
    // unknown path also gets 401, but only a matched group sets the marker.
    const missingResources = new Map([
      ["/asset/{id}", "Asset not found"],
      ["/user/avatar/{id}", "Avatar not found"],
      ["/team/avatar/{id}", "Avatar not found"],
      ["/organization/avatar/{organizationId}", "Avatar not found"],
      [
        "/mcp/authorize/request/{requestId}",
        '{"error":"invalid_or_expired_request"}',
      ],
    ]);
    // Still served by Hono only, so there is no marker to look for; the
    // comparison above proves they exist. Moving one to Effect fails here
    // until it leaves this list, which must be empty before Hono goes.
    const honoOnly = new Set([
      "patch /github-integration/board/{boardId}",
      "post /github-integration/import-issues",
      "patch /gitea-integration/board/{boardId}",
      "post /gitea-integration/import-issues",
      "post /data-table/organization/{organizationId}/{tableId}/row-export",
      "get /data-table/organization/{organizationId}/{tableId}/fields/{fieldId}/link-options",
      "get /data-table/organization/{organizationId}/{tableId}/rows/{rowId}/links/{fieldId}",
      "post /data-table/organization/{organizationId}/{tableId}/rows/{rowId}/links/{fieldId}",
      "post /data-table/organization/{organizationId}/{tableId}/rows/{rowId}/links/{fieldId}/new-row",
    ]);
    for (const [path, operations] of Object.entries(paths)) {
      for (const method of Object.keys(operations)) {
        const url = `/api${path.replace(/\{[^}]+\}/g, "openapi-probe")}`;
        const res = await app.request(url, {
          method: method.toUpperCase(),
          headers: { "Content-Type": "application/json" },
          body: method === "get" || method === "head" ? undefined : "{}",
        });
        const operation = `${method} ${path}`;
        if (method === "get" && missingResources.has(path)) {
          expect.soft(res.status, operation).toBe(404);
          expect
            .soft(await res.text(), operation)
            .toBe(missingResources.get(path));
        } else if (path.startsWith("/auth/")) {
          expect.soft([200, 400, 401, 403], operation).toContain(res.status);
        } else if (path.startsWith("/mcp/")) {
          expect.soft(res.status, operation).toBe(400);
        } else if (path === "/config" || path === "/instance/status") {
          expect.soft(res.status, operation).toBe(200);
        } else if (honoOnly.delete(operation)) {
          expect.soft(res.status, operation).toBe(401);
          expect.soft(res.headers.get("x-kaneo-face"), operation).toBeNull();
        } else {
          expect
            .soft(res.headers.get("x-kaneo-face"), operation)
            .toBe("effect");
        }
      }
    }
    expect([...honoOnly]).toEqual([]);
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
