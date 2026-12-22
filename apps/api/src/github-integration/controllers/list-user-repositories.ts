import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  organizationGithubInstallationTable,
  organizationMemberTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { getGithubApp } from "../../plugins/github/utils/github-app";
import { GitHubIntegrationOperationError } from "../errors";

export const listUserRepositoriesEffect = Effect.fn(
  "githubIntegration.listUserRepositories",
)(function* (userId: string) {
  const githubApp = getGithubApp();

  if (!githubApp) {
    return yield* new GitHubIntegrationOperationError({
      message: "GitHub app not configured",
    });
  }

  // The app itself can read every account that installed it, so list only the
  // accounts connected to an organization this user belongs to.
  const database = yield* Database;
  const installations = yield* database.query((db) =>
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
      ),
  );

  return yield* Effect.tryPromise({
    try: () => listRepositoriesForInstallations(githubApp, installations),
    catch: (cause) =>
      new GitHubIntegrationOperationError({
        message: "Failed to fetch repositories from GitHub",
        cause,
      }),
  });
});

/**
 * Verbatim pre-migration loop body: paginate each installation's repos,
 * tolerating per-installation failures (warn + keep the installation).
 */
async function listRepositoriesForInstallations(
  githubApp: NonNullable<ReturnType<typeof getGithubApp>>,
  installations: { id: number; login: string; type: string }[],
) {
  const allRepositories = [];
  const installationsWithRepos = [];

  for (const installation of installations) {
    try {
      const installationOctokit = await githubApp.getInstallationOctokit(
        installation.id,
      );

      // Use pagination to fetch ALL repositories for this installation
      const repos = await installationOctokit.paginate(
        installationOctokit.rest.apps.listReposAccessibleToInstallation,
        {
          per_page: 100, // GitHub's maximum
        },
      );

      // Store installation info with repository names for UI
      installationsWithRepos.push({
        id: installation.id,
        account: { login: installation.login, type: installation.type },
        repositories: repos.map((repo) => repo.full_name),
      });

      const mappedRepos = repos.map((repo) => ({
        id: repo.id,
        name: repo.name,
        full_name: repo.full_name,
        private: repo.private,
        owner: {
          login: repo.owner.login,
          avatar_url: repo.owner.avatar_url,
          type: repo.owner.type,
        },
        description: repo.description,
        html_url: repo.html_url,
        permissions: repo.permissions
          ? {
              admin: repo.permissions.admin,
              push: repo.permissions.push,
              pull: repo.permissions.pull,
            }
          : undefined,
        updated_at: repo.updated_at || new Date().toISOString(),
        installation_id: installation.id,
      }));

      allRepositories.push(...mappedRepos);
    } catch (error) {
      console.warn(
        `Failed to get repositories for installation ${installation.id}:`,
        error,
      );
      // Still add installation info even if repo fetch fails
      installationsWithRepos.push({
        id: installation.id,
        account: { login: installation.login, type: installation.type },
        repositories: [],
      });
    }
  }

  // Remove duplicates and sort by most recently updated
  const uniqueRepositories = allRepositories
    .filter(
      (repo, index, self) => index === self.findIndex((r) => r.id === repo.id),
    )
    .sort(
      (a, b) =>
        new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    );

  return {
    repositories: uniqueRepositories,
    installations: installationsWithRepos,
    total: uniqueRepositories.length,
  };
}

/** Promise boundary (same signature as before the migration). */
const listUserRepositories = (userId: string) =>
  Effect.runPromise(listUserRepositoriesEffect(userId));

export default listUserRepositories;
