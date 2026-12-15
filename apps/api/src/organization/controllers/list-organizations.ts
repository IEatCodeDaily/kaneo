import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { schema } from "../../database";
import { Database } from "../../database/service";

/**
 * Organizations the authenticated principal can access.
 *
 * Exists because the MCP `list_organizations` tool used to call the Better
 * Auth route `/api/auth/organization/list`, which only accepts user sessions —
 * agent/API keys got INVALID_API_KEY, so an agent could never discover the
 * organization id that every other org-scoped tool requires.
 *
 * Scoping rules mirror validateOrganizationAccess:
 * - an agent key carries `metadata.organizationId` and sees ONLY that org
 * - otherwise the key acts as its owning user: membership list
 */
export const listOrganizationsEffect = Effect.fn(
  "organization.listOrganizations",
)(function* (userId: string, apiKeyMetadata?: unknown) {
  const database = yield* Database;
  const agentOrganizationId = parseAgentOrganizationId(apiKeyMetadata);
  if (agentOrganizationId) {
    return yield* database.query((db) =>
      db
        .select({
          id: schema.organizationTable.id,
          name: schema.organizationTable.name,
          slug: schema.organizationTable.slug,
          logo: schema.organizationTable.logo,
        })
        .from(schema.organizationTable)
        .where(eq(schema.organizationTable.id, agentOrganizationId)),
    );
  }

  return yield* database.query((db) =>
    db
      .select({
        id: schema.organizationTable.id,
        name: schema.organizationTable.name,
        slug: schema.organizationTable.slug,
        logo: schema.organizationTable.logo,
        role: schema.organizationMemberTable.role,
      })
      .from(schema.organizationMemberTable)
      .innerJoin(
        schema.organizationTable,
        eq(
          schema.organizationMemberTable.organizationId,
          schema.organizationTable.id,
        ),
      )
      .where(eq(schema.organizationMemberTable.userId, userId)),
  );
});

/** Promise boundary (same signature as before the migration). */
const listOrganizations = (userId: string, apiKeyMetadata?: unknown) =>
  Effect.runPromise(listOrganizationsEffect(userId, apiKeyMetadata));

export default listOrganizations;

function parseAgentOrganizationId(metadata?: unknown): string | null {
  if (!metadata) return null;
  try {
    /*
      Better Auth may hand metadata back as a parsed object OR as the raw JSON
      string, depending on the code path. Accept both — the DB row stores a
      JSON string, verifyApiKey returns an object.
    */
    const parsed = (
      typeof metadata === "string" ? JSON.parse(metadata) : metadata
    ) as {
      type?: string;
      organizationId?: string;
    } | null;
    if (parsed?.type === "agent" && parsed.organizationId) {
      return parsed.organizationId;
    }
  } catch {
    // Legacy API keys may contain arbitrary metadata.
  }
  return null;
}
