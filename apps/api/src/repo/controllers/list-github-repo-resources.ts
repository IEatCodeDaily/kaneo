import { eq } from "drizzle-orm";
import { Effect, Result } from "effect";
import { Database } from "../../database/service";
import { repoTable } from "../../database/schema";
import { RepoNotFoundError, RepoOperationError } from "../errors";
import { getGitHubRepoClientEffect } from "./manage-github-repo";

export type GitHubRelease = {
  id: number;
  tagName: string;
  name: string | null;
  body: string | null;
  publishedAt: string | null;
  createdAt: string;
  isDraft: boolean;
  isPrerelease: boolean;
  url: string;
  assets: Array<{
    id: number;
    name: string;
    size: number;
    downloadUrl: string;
    downloadCount: number;
  }>;
};

export type GitHubPackage = {
  id: number;
  name: string;
  packageType: string;
  visibility: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  versionCount: number;
};

function toPackage(pkg: {
  id: number;
  name: string;
  package_type: string;
  visibility: string;
  html_url: string;
  created_at: string;
  updated_at: string;
  version_count: number;
}): GitHubPackage {
  return {
    id: pkg.id,
    name: pkg.name,
    packageType: pkg.package_type,
    visibility: pkg.visibility,
    url: pkg.html_url,
    createdAt: pkg.created_at,
    updatedAt: pkg.updated_at,
    versionCount: pkg.version_count,
  };
}

/** Lists live GitHub releases. Non-GitHub repositories return an empty list. */
export const listGitHubRepoReleasesEffect = Effect.fn(
  "repo.listGitHubRepoReleases",
)(function* (repoId: string) {
  if (!(yield* isGitHubRepoEffect(repoId))) return [];

  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const releases = yield* Effect.tryPromise({
    try: () =>
      octokit.paginate(octokit.rest.repos.listReleases, {
        owner: repo.owner,
        repo: repo.name,
        per_page: 100,
      }),
    catch: (cause) => new RepoOperationError({ cause }),
  });

  return releases.map((release) => ({
    id: release.id,
    tagName: release.tag_name,
    name: release.name ?? null,
    body: release.body ?? null,
    publishedAt: release.published_at ?? null,
    createdAt: release.created_at,
    isDraft: release.draft,
    isPrerelease: release.prerelease,
    url: release.html_url,
    assets: release.assets.map((asset) => ({
      id: asset.id,
      name: asset.name,
      size: asset.size,
      downloadUrl: asset.browser_download_url,
      downloadCount: asset.download_count,
    })),
  }));
});

/** Promise boundary (same signature as before the migration). */
const listGitHubRepoReleases = (repoId: string) =>
  Effect.runPromise(listGitHubRepoReleasesEffect(repoId));

/**
 * Lists container packages owned by the repository owner. GitHub packages are
 * owner-scoped rather than repo-scoped, and GitHub Apps may not have Packages
 * permission. A missing/inaccessible endpoint is deliberately an empty list.
 */
export const listGitHubRepoPackagesEffect = Effect.fn(
  "repo.listGitHubRepoPackages",
)(function* (repoId: string) {
  if (!(yield* isGitHubRepoEffect(repoId))) return [];

  const { repo, octokit } = yield* getGitHubRepoClientEffect(repoId);
  const parameters = {
    username: repo.owner,
    package_type: "container" as const,
    per_page: 100,
  };

  const userPackages = yield* Effect.result(
    Effect.tryPromise({
      try: () =>
        octokit.paginate("GET /users/{username}/packages", parameters),
      catch: (cause) => new RepoOperationError({ cause }),
    }),
  );
  if (Result.isSuccess(userPackages)) {
    return userPackages.success.map(toPackage);
  }

  const orgPackages = yield* Effect.result(
    Effect.tryPromise({
      try: () =>
        octokit.paginate("GET /orgs/{org}/packages", {
          org: repo.owner,
          package_type: "container",
          per_page: 100,
        }),
      catch: (cause) => new RepoOperationError({ cause }),
    }),
  );
  if (Result.isSuccess(orgPackages)) {
    return orgPackages.success.map(toPackage);
  }
  // The GitHub Packages API returns 404 when Packages permission is absent
  // or when the owner type does not match. Do not expose provider details.
  return [];
});

/** Promise boundary (same signature as before the migration). */
const listGitHubRepoPackages = (repoId: string) =>
  Effect.runPromise(listGitHubRepoPackagesEffect(repoId));

function isGitHubRepoEffect(repoId: string) {
  return Effect.gen(function* () {
    const database = yield* Database;
    const [repo] = yield* database.query((db) =>
      db
        .select({ provider: repoTable.provider })
        .from(repoTable)
        .where(eq(repoTable.id, repoId))
        .limit(1),
    );

    if (!repo) {
      return yield* new RepoNotFoundError({ message: "Repo not found" });
    }
    return (repo as { provider: string }).provider === "github";
  });
}

export { listGitHubRepoReleases, listGitHubRepoPackages };
