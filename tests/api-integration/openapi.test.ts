import { describe, expect, it } from "vitest";
import { createApp } from "../../apps/api/src/index";

describe("API integration: openapi", () => {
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
