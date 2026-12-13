import { createHash } from "node:crypto";
import { Data, Effect } from "effect";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { Database } from "../database/service";
import { schema } from "../database/schema";

function hashApiKey(key: string): string {
  const hash = createHash("sha256").update(key).digest();
  return hash
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function parsePermissions(raw: string | null): Record<string, string[]> | null {
  if (raw === null) return null;

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const permissions: Record<string, string[]> = {};
  for (const [resource, actions] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (!Array.isArray(actions)) return {};
    if (actions.some((action) => typeof action !== "string")) return {};
    permissions[resource] = actions as string[];
  }
  return permissions;
}

/**
 * Looks up an API key by its bearer value. Database access runs through the
 * Database service (failures surface as `DatabaseError`); the returned
 * payload shape is unchanged.
 */
export const verifyApiKeyEffect = Effect.fn("verifyApiKey")(function* (
  key: string,
) {
  const database = yield* Database;
  const hashedKey = hashApiKey(key);

  const [apiKey] = yield* database.query((db) =>
    db
      .select()
      .from(schema.apikeyTable)
      .where(
        and(
          eq(schema.apikeyTable.key, hashedKey),
          eq(schema.apikeyTable.enabled, true),
          or(
            isNull(schema.apikeyTable.expiresAt),
            gt(schema.apikeyTable.expiresAt, new Date()),
          ),
        ),
      )
      .limit(1),
  );

  if (!apiKey) {
    return null;
  }

  return {
    valid: true,
    key: {
      id: apiKey.id,
      userId: apiKey.referenceId ?? apiKey.userId ?? "",
      name: apiKey.name,
      prefix: apiKey.prefix,
      start: apiKey.start,
      enabled: apiKey.enabled ?? false,
      expiresAt: apiKey.expiresAt,
      permissions: parsePermissions(apiKey.permissions),
      refillInterval: apiKey.refillInterval,
      refillAmount: apiKey.refillAmount,
      lastRefillAt: apiKey.lastRefillAt,
      rateLimitEnabled: apiKey.rateLimitEnabled,
      rateLimitTimeWindow: apiKey.rateLimitTimeWindow,
      rateLimitMax: apiKey.rateLimitMax,
      requestCount: apiKey.requestCount,
      remaining: apiKey.remaining,
      lastRequest: apiKey.lastRequest,
      metadata: apiKey.metadata
        ? (JSON.parse(apiKey.metadata) as Record<string, unknown>)
        : null,
    },
  };
});

/** Promise boundary for unmigrated callers (same signature as before). */
export async function verifyApiKey(key: string) {
  return Effect.runPromise(verifyApiKeyEffect(key));
}
