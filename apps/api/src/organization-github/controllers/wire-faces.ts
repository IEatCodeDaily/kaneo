import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { organizationGithubInstallationTable } from "../../database/schema";
import { Database } from "../../database/service";

// The private installation operations in organization-github/index.ts.
export const listOrganizationInstallationsEffect = Effect.fn(
  "organizationGithub.listInstallations",
)(function* (organizationId: string) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db
      .select()
      .from(organizationGithubInstallationTable)
      .where(
        eq(organizationGithubInstallationTable.organizationId, organizationId),
      ),
  );
});

export const deleteOrganizationInstallationEffect = Effect.fn(
  "organizationGithub.deleteInstallation",
)(function* (organizationId: string, installationId: number) {
  const database = yield* Database;
  yield* database.query((db) =>
    db
      .delete(organizationGithubInstallationTable)
      .where(
        and(
          eq(
            organizationGithubInstallationTable.organizationId,
            organizationId,
          ),
          eq(
            organizationGithubInstallationTable.installationId,
            installationId,
          ),
        ),
      ),
  );
  return { success: true };
});
