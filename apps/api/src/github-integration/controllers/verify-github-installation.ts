import { Effect, Result } from "effect";
import { getGithubApp } from "../../plugins/github/utils/github-app";
import { GitHubIntegrationOperationError } from "../errors";
import { connectedInstallationsEffect } from "./connected-installations";

type InstallationShape = {
  id: number;
  permissions: Record<string, string>;
};

type RepoShape = { id: number; private: boolean };

function checkPermissions(
  permissions: Record<string, string> | undefined,
  required: string[],
): boolean {
  if (!permissions) return false;

  return required.every((perm) => {
    const permissionLevel = permissions[perm];
    return permissionLevel === "write" || permissionLevel === "admin";
  });
}

function getMissingPermissions(
  permissions: Record<string, string> | undefined,
  required: string[],
): string[] {
  if (!permissions) return required;

  return required.filter((perm) => {
    const permissionLevel = permissions[perm];
    return permissionLevel !== "write" && permissionLevel !== "admin";
  });
}

async function getRepositoryId(owner: string, repo: string): Promise<number> {
  const githubApp = getGithubApp();

  if (!githubApp) {
    return 0;
  }

  try {
    const { data } = await githubApp.octokit.rest.repos.get({
      owner,
      repo,
    });
    return data.id;
  } catch {
    return 0;
  }
}

export const verifyGithubInstallationEffect = Effect.fn(
  "githubIntegration.verify",
)(function* ({
  userId,
  repositoryOwner,
  repositoryName,
}: {
  userId: string;
  repositoryOwner: string;
  repositoryName: string;
}) {
  const githubApp = getGithubApp();

  // Pre-migration the unconfigured guard threw inside the outer try and its
  // catch composed the final message; keep the composed face byte-identical.
  const unconfigured = () =>
    new GitHubIntegrationOperationError({
      message:
        "Failed to verify GitHub installation: GitHub app not configured",
    });
  if (!githubApp) {
    return yield* unconfigured();
  }

  const connected = yield* connectedInstallationsEffect(userId);

  // One bootstrap window over installation lookup + installation octokit +
  // repo lookup — exactly the pre-migration outer try. Any 404 in it takes
  // the repo-recheck path; anything else composes the message-led 500.
  const bootstrapResult = yield* Effect.result(
    Effect.gen(function* () {
      const { data: installation } = yield* Effect.tryPromise({
        try: () =>
          githubApp.octokit.rest.apps.getRepoInstallation({
            owner: repositoryOwner,
            repo: repositoryName,
          }),
        catch: (cause) => new GitHubIntegrationOperationError({ cause }),
      });
      // Answer as if the app were not installed, so a private repository
      // looks the same as one that does not exist.
      if (!connected.some(({ id }) => id === installation.id)) {
        return yield* new GitHubIntegrationOperationError({
          cause: { status: 404 },
        });
      }
      const octokit = yield* Effect.tryPromise({
        try: () => githubApp.getInstallationOctokit(installation.id),
        catch: (cause) => new GitHubIntegrationOperationError({ cause }),
      });
      const { data: repo } = yield* Effect.tryPromise({
        try: () =>
          octokit.rest.repos.get({
            owner: repositoryOwner,
            repo: repositoryName,
          }),
        catch: (cause) => new GitHubIntegrationOperationError({ cause }),
      });
      return {
        installation: installation as InstallationShape,
        repo: repo as RepoShape,
      };
    }),
  );

  if (Result.isFailure(bootstrapResult)) {
    const githubError = bootstrapResult.failure.cause as {
      status?: number;
      message?: string;
    };

    if (githubError?.status === 404) {
      const repoResult = yield* Effect.result(
        Effect.tryPromise({
          try: () =>
            githubApp.octokit.rest.repos.get({
              owner: repositoryOwner,
              repo: repositoryName,
            }),
          catch: (cause) => new GitHubIntegrationOperationError({ cause }),
        }),
      );

      if (Result.isFailure(repoResult)) {
        const repoGithubError = repoResult.failure.cause as {
          status?: number;
          message?: string;
        };

        if (repoGithubError?.status === 404) {
          return {
            isInstalled: false,
            installationId: null,
            repositoryExists: false,
            repositoryPrivate: null,
            permissions: null,
            hasRequiredPermissions: false,
            missingPermissions: [],
            settingsUrl: undefined,
            installationUrl: undefined,
            message:
              "Repository does not exist, or its GitHub account is not connected to your organization",
          };
        }
        return yield* new GitHubIntegrationOperationError({
          message: `Failed to verify GitHub installation: ${repoGithubError?.status || repoGithubError?.message || "Unknown error"}`,
        });
      }

      const repoId = yield* Effect.promise(() =>
        getRepositoryId(repositoryOwner, repositoryName),
      );

      return {
        isInstalled: false,
        installationId: null,
        repositoryExists: true,
        repositoryPrivate: null,
        permissions: null,
        hasRequiredPermissions: false,
        missingPermissions: [],
        message:
          "Repository exists, but the GitHub App is not installed or its account is not connected to your organization",
        installationUrl: process.env.GITHUB_APP_NAME
          ? `https://github.com/apps/${process.env.GITHUB_APP_NAME}/installations/new/permissions?target_id=${repoId}`
          : undefined,
        settingsUrl: process.env.GITHUB_APP_NAME
          ? `https://github.com/apps/${process.env.GITHUB_APP_NAME}`
          : undefined,
      };
    }

    return yield* new GitHubIntegrationOperationError({
      message: `Failed to verify GitHub installation: ${githubError?.message || "Unknown error"}`,
    });
  }

  const { installation, repo } = bootstrapResult.success;

  const requiredPermissions = ["issues"];
  const hasRequiredPermissions = checkPermissions(
    installation.permissions,
    requiredPermissions,
  );
  const missingPermissions = getMissingPermissions(
    installation.permissions,
    requiredPermissions,
  );

  if (!hasRequiredPermissions) {
    return {
      isInstalled: true,
      installationId: installation.id,
      repositoryExists: true,
      repositoryPrivate: repo.private,
      permissions: installation.permissions,
      hasRequiredPermissions: false,
      missingPermissions,
      message: `GitHub App is installed but missing required permissions: ${missingPermissions.join(", ")}`,
      settingsUrl: `https://github.com/settings/installations/${installation.id}`,
      installationUrl: process.env.GITHUB_APP_NAME
        ? `https://github.com/apps/${process.env.GITHUB_APP_NAME}/installations/new/permissions?target_id=${repo.id}`
        : undefined,
    };
  }

  return {
    isInstalled: true,
    installationId: installation.id,
    repositoryExists: true,
    repositoryPrivate: repo.private,
    permissions: installation.permissions,
    hasRequiredPermissions: true,
    missingPermissions: [],
    installationUrl: `https://github.com/apps/${process.env.GITHUB_APP_NAME}/installations/new/permissions?target_id=${repo.id}`,
    message:
      "GitHub App is properly installed and has all required permissions",
    settingsUrl: `https://github.com/settings/installations/${installation.id}`,
  };
});

/** Promise boundary (same signature as before the migration). */
const verifyGithubInstallation = (input: {
  userId: string;
  repositoryOwner: string;
  repositoryName: string;
}) => Effect.runPromise(verifyGithubInstallationEffect(input));

export default verifyGithubInstallation;
