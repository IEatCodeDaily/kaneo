import { Effect } from "effect";
import { getGithubApp } from "../plugins/github/utils/github-app";
import { listOrganizationInstallationsEffect } from "./controllers/wire-faces";
import { GithubAppNotConfiguredError } from "./errors";

const listInstallationRepositoriesEffect = Effect.fn(
  "organizationGithub.listRepositories",
)(function* (organizationId: string) {
  const installations =
    yield* listOrganizationInstallationsEffect(organizationId);
  const app = getGithubApp();
  if (!app) {
    return yield* new GithubAppNotConfiguredError({
      message: "GitHub App is not configured",
    });
  }
  return yield* Effect.tryPromise({
    try: async () => {
      const repositories = [] as unknown[];
      for (const installation of installations) {
        const octokit = await app.getInstallationOctokit(
          installation.installationId,
        );
        const repos = await octokit.paginate(
          octokit.rest.apps.listReposAccessibleToInstallation,
          { per_page: 100 },
        );
        repositories.push(
          ...repos.map((repo) => ({
            id: repo.id,
            owner: repo.owner.login,
            name: repo.name,
            fullName: repo.full_name,
            url: repo.html_url,
            description: repo.description,
            isPrivate: repo.private,
            defaultBranch: repo.default_branch,
            installationId: installation.installationId,
          })),
        );
      }
      return repositories;
    },
    catch: (cause) => {
      // Declared delta (review F2): the octokit rejection rides the defect
      // channel → runRoute → HTTPException 500 with the message as PLAIN
      // TEXT. Pre-migration the raw throw reached app.onError's JSON
      // envelope {"message":"Internal Server Error","error":<msg>} — the
      // 500 status is kept, the body shape is not. Pinned in index.test.ts.
      throw cause;
    },
  });
});

export { listInstallationRepositoriesEffect };
