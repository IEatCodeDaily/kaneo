import { auth } from "../auth";
import kaneoSpec from "../openapi/kaneo-paths.json";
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
} from "../utils/openapi-spec";

/*
  GET /api/openapi. Lifted verbatim from the Hono handler in index.ts: the
  merge is shallow and the normalizers mutate nested schemas, so the clone
  and the normalization pipeline must stay exactly as they are.
*/
export async function openApiDocument(): Promise<unknown> {
  const serverUrl = normalizeApiServerUrl(
    process.env.KANEO_API_URL || "https://cloud.kaneo.app",
  );

  const spec = {
    ...structuredClone(kaneoSpec),
    servers: [{ url: serverUrl, description: "Stellarc API Server" }],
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
  return ensureOperationSummaries(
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
  );
}
