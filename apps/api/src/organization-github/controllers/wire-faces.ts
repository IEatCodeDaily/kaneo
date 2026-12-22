import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { organizationGithubInstallationTable } from "../../database/schema";
import { Database } from "../../database/service";
import { GithubInstallationForbiddenError } from "../errors";
import { saveOrganizationInstallationEffect } from "../install-callback";
import { listAdministeredInstallationsEffect } from "./list-administered-installations";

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

export const connectOrganizationInstallationEffect = Effect.fn(
  "organizationGithub.connectInstallation",
)(function* (organizationId: string, installationId: number, userId: string) {
  // Defence in depth: the UI only offers installations the user
  // administers, but the endpoint must enforce it too, or any org
  // could claim any installation by calling this directly.
  const administered = yield* listAdministeredInstallationsEffect({
    organizationId,
    userId,
  });
  if (!administered.some((i) => i.id === installationId)) {
    return yield* new GithubInstallationForbiddenError({
      message: "You do not administer this GitHub App installation",
    });
  }
  return yield* saveOrganizationInstallationEffect(
    organizationId,
    installationId,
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
