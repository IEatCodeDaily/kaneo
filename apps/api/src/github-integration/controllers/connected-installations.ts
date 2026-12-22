import { and, desc, eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  organizationGithubInstallationTable,
  organizationMemberTable,
} from "../../database/schema";
import { Database } from "../../database/service";

/**
 * GitHub accounts connected to an organization this user belongs to. The app
 * itself can read every account that installed it, so anything that answers a
 * user about a repository has to stay within this list.
 */
export const connectedInstallationsEffect = Effect.fn(
  "githubIntegration.connectedInstallations",
)(function* (userId: string) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db
      .selectDistinctOn([organizationGithubInstallationTable.installationId], {
        id: organizationGithubInstallationTable.installationId,
        login: organizationGithubInstallationTable.accountLogin,
        type: organizationGithubInstallationTable.accountType,
      })
      .from(organizationGithubInstallationTable)
      .innerJoin(
        organizationMemberTable,
        and(
          eq(
            organizationMemberTable.organizationId,
            organizationGithubInstallationTable.organizationId,
          ),
          eq(organizationMemberTable.userId, userId),
        ),
      )
      .orderBy(
        organizationGithubInstallationTable.installationId,
        desc(organizationGithubInstallationTable.updatedAt),
      ),
  );
});
