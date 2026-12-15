import { Effect } from "effect";
import { Octokit } from "octokit";
import { getUsableDelegatedToken } from "../../github-delegation";
import { GithubInstallationListError } from "../errors";

type Installation = {
  id: number;
  account?: {
    id?: number;
    login?: string;
    type?: string;
    avatar_url?: string;
  } | null;
  repository_selection?: string;
  permissions?: Record<string, string>;
};

/** List only GitHub App installations visible to the acting GitHub user. */
export const listAdministeredInstallationsEffect = Effect.fn(
  "organizationGithub.listAdministeredInstallations",
)(function* ({ userId }: { organizationId: string; userId: string }) {
  const accessToken = yield* Effect.promise(() =>
    getUsableDelegatedToken(userId),
  );
  if (!accessToken) return [];

  return yield* Effect.tryPromise({
    try: async () => {
      const octokit = new Octokit({ auth: accessToken });
      const installations = await octokit.paginate(
        octokit.rest.apps.listInstallationsForAuthenticatedUser,
        { per_page: 100 },
      );
      return installations as Installation[];
    },
    catch: (cause) =>
      new GithubInstallationListError({
        message:
          cause instanceof Error
            ? cause.message
            : "Failed to list installations",
        cause,
      }),
  });
});

/** Promise boundary (same signature as before the migration). */
export async function listAdministeredInstallations({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  return Effect.runPromise(
    listAdministeredInstallationsEffect({ organizationId, userId }),
  );
}

export function toInstallationResponse(installation: Installation) {
  return {
    installationId: installation.id,
    accountId: installation.account?.id,
    accountLogin: installation.account?.login,
    accountType: installation.account?.type,
    accountAvatarUrl: installation.account?.avatar_url,
    repositorySelection: installation.repository_selection,
    permissions: installation.permissions,
  };
}
