import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { repoTable } from "../../database/schema";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getGithubApp: vi.fn(),
  getInstallationOctokit: vi.fn(),
  getUsableDelegatedToken: vi.fn(),
  syncGitHubRepo: vi.fn(),
  syncGitHubIssue: vi.fn(),
  getRepoIssue: vi.fn(),
  getRepoPullRequest: vi.fn(),
  delegatedCreateComment: vi.fn(),
}));

// The delegated identity is built via `new Octokit({ auth })` inside the
// controller; replace the class so tests never touch the network.
vi.mock("octokit", () => ({
  Octokit: class {
    rest = { issues: { createComment: mocks.delegatedCreateComment } };
  },
}));

vi.mock("../../plugins/github/utils/github-app", () => ({
  getGithubApp: mocks.getGithubApp,
  getInstallationOctokit: mocks.getInstallationOctokit,
}));

vi.mock("../../github-delegation", () => ({
  getUsableDelegatedToken: mocks.getUsableDelegatedToken,
}));

vi.mock("../services/sync-github-repo", () => ({
  syncGitHubRepo: mocks.syncGitHubRepo,
  syncGitHubRepoEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.syncGitHubRepo(...args)),
  syncGitHubIssue: mocks.syncGitHubIssue,
  syncGitHubIssueEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.syncGitHubIssue(...args)),
}));

vi.mock("./get-repo-issue", () => ({
  getRepoIssue: mocks.getRepoIssue,
  getRepoIssueEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getRepoIssue(...args)),
}));
vi.mock("./get-repo-pull-request", () => ({
  getRepoPullRequest: mocks.getRepoPullRequest,
  getRepoPullRequestEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getRepoPullRequest(...args)),
}));

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import {
  createGitHubComment,
  getActingOctokit,
  getGitHubRepoClient,
  mergeGitHubPullRequest,
  resolveInstallationId,
  updateGitHubItem,
} from "./manage-github-repo";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const githubRepo = {
  id: "r1",
  provider: "github",
  owner: "acme",
  name: "app",
  config: { installationId: 42 },
  organizationId: "o1",
} as unknown as typeof repoTable.$inferSelect;

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
  mocks.getGithubApp.mockReturnValue(null);
  mocks.getInstallationOctokit.mockResolvedValue({
    rest: { issues: { update: vi.fn().mockResolvedValue({}) } },
  });
  mocks.getUsableDelegatedToken.mockResolvedValue(null);
  mocks.syncGitHubRepo.mockResolvedValue({ issues: 1, pullRequests: 1 });
});

describe("resolveInstallationId parity", () => {
  it("422s when the App is unconfigured and there is no cached id", async () => {
    const repo = { ...githubRepo, config: {} };
    const error = await failureOf(() => resolveInstallationId(repo));
    expect(error?.status ?? error?.constructor?.status).toBe(422);
    expect(error?.message).toBe(
      "GitHub App is not configured on this instance",
    );
  });

  it("falls back to the cached installation id when the App is unconfigured", async () => {
    expect(await resolveInstallationId(githubRepo)).toBe(42);
  });

  it("resolves the live installation and self-heals the cache", async () => {
    const app = {
      octokit: {
        request: vi.fn().mockResolvedValue({ data: { id: 77 } }),
      },
    };
    mocks.getGithubApp.mockReturnValue(app);
    expect(await resolveInstallationId(githubRepo)).toBe(77);
  });

  it("422s with the owner when the App has no installation on the account", async () => {
    const app = {
      octokit: {
        request: vi
          .fn()
          .mockRejectedValue(Object.assign(new Error("gone"), { status: 404 })),
      },
    };
    mocks.getGithubApp.mockReturnValue(app);
    const error = await failureOf(() => resolveInstallationId(githubRepo));
    expect(error?.status ?? error?.constructor?.status).toBe(422);
    expect(error?.message).toBe(
      'The Kaneo GitHub App is not installed on "acme". Install it for that account, then reload.',
    );
  });

  it("carries the original error for non-404 installation lookup failures", async () => {
    const boom = Object.assign(new Error("rate limited"), { status: 403 });
    const app = { octokit: { request: vi.fn().mockRejectedValue(boom) } };
    mocks.getGithubApp.mockReturnValue(app);
    const error = (await failureOf(() =>
      resolveInstallationId(githubRepo),
    )) as { cause?: unknown };
    // Raw rethrow pre-migration; the tagged wrapper carries it as `.cause`
    // after the Effect migration — either way the original failure survives.
    expect(error === boom || error?.cause === boom).toBe(true);
  });
});

describe("getGitHubRepoClient parity", () => {
  it("404s when the repo is missing", async () => {
    state.set(fakeDb({ query: { repoTable: { first: undefined } } }));
    const error = await failureOf(() => getGitHubRepoClient("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Repo not found");
  });

  it("400s for non-GitHub repos", async () => {
    state.set(
      fakeDb({
        query: { repoTable: { first: { ...githubRepo, provider: "gitea" } } },
      }),
    );
    const error = await failureOf(() => getGitHubRepoClient("r1"));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "GitHub mutations are only supported for GitHub repos",
    );
  });

  it("returns the repo and installation octokit", async () => {
    const octokit = { rest: {} };
    mocks.getInstallationOctokit.mockResolvedValue(octokit);
    state.set(fakeDb({ query: { repoTable: { first: githubRepo } } }));
    const client = await getGitHubRepoClient("r1");
    expect(client.repo).toEqual(githubRepo);
    expect(client.octokit).toBe(octokit);
    expect(mocks.getInstallationOctokit).toHaveBeenCalledWith(42);
  });
});

describe("getActingOctokit parity", () => {
  it("uses the installation client without a delegated grant", async () => {
    const installationOctokit = { rest: {} };
    mocks.getInstallationOctokit.mockResolvedValue(installationOctokit);
    state.set(fakeDb({ query: { repoTable: { first: githubRepo } } }));
    const acting = await getActingOctokit("r1", "u1");
    expect(acting.actedAsUser).toBe(false);
    expect(acting.octokit).toBe(installationOctokit);
  });

  it("acts as the member when a delegated grant exists", async () => {
    const installationOctokit = { rest: {} };
    mocks.getInstallationOctokit.mockResolvedValue(installationOctokit);
    mocks.getUsableDelegatedToken.mockResolvedValue("gho_delegated");
    state.set(fakeDb({ query: { repoTable: { first: githubRepo } } }));
    const acting = await getActingOctokit("r1", "u1");
    expect(acting.actedAsUser).toBe(true);
    expect(acting.octokit).not.toBe(installationOctokit);
  });
});

describe("updateGitHubItem parity", () => {
  it("400s when no field is provided", async () => {
    const error = await failureOf(() =>
      updateGitHubItem({
        repoId: "r1",
        number: 7,
        kind: "issue",
        updates: {},
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("At least one field is required");
  });

  it("updates the issue and returns the fresh mirror row", async () => {
    const update = vi.fn().mockResolvedValue({});
    mocks.getInstallationOctokit.mockResolvedValue({
      rest: { issues: { update } },
    });
    mocks.getRepoIssue.mockResolvedValue({ number: 7, title: "x" });
    state.set(fakeDb({ query: { repoTable: { first: githubRepo } } }));
    const result = await updateGitHubItem({
      repoId: "r1",
      number: 7,
      kind: "issue",
      updates: { title: "x" },
      userId: "u1",
    });
    expect(result).toEqual({ number: 7, title: "x" });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 7, title: "x" }),
    );
    expect(mocks.syncGitHubRepo).toHaveBeenCalledWith("r1");
    expect(mocks.getRepoIssue).toHaveBeenCalledWith("r1", 7);
  });

  it("returns the pull request row for pullRequest kind", async () => {
    const update = vi.fn().mockResolvedValue({});
    mocks.getInstallationOctokit.mockResolvedValue({
      rest: { issues: { update } },
    });
    mocks.getRepoPullRequest.mockResolvedValue({ number: 9 });
    state.set(fakeDb({ query: { repoTable: { first: githubRepo } } }));
    const result = await updateGitHubItem({
      repoId: "r1",
      number: 9,
      kind: "pullRequest",
      updates: { state: "closed" },
      userId: "u1",
    });
    expect(result).toEqual({ number: 9 });
    expect(mocks.getRepoPullRequest).toHaveBeenCalledWith("r1", 9);
  });
});

describe("createGitHubComment parity", () => {
  it("posts via the installation and attributes the Kaneo App", async () => {
    const createComment = vi.fn().mockResolvedValue({
      data: { id: 55, html_url: "u1", created_at: "2026-01-01" },
    });
    mocks.getInstallationOctokit.mockResolvedValue({
      rest: { issues: { createComment } },
    });
    state.set(fakeDb({ selectQueue: [[{ name: "Raisal" }]] }));
    const result = await createGitHubComment({
      owner: "acme",
      repo: "app",
      number: 7,
      body: "hi",
      userId: "u1",
      installationOctokit: { rest: { issues: { createComment } } } as never,
    });
    expect(result.author).toBe("github-app");
    expect(result.id).toBe("55");
    expect(result.url).toBe("u1");
    expect(createComment).toHaveBeenCalledWith(
      expect.objectContaining({ issue_number: 7 }),
    );
  });

  it("posts with the delegated identity when a grant exists", async () => {
    const installationCreate = vi.fn();
    mocks.delegatedCreateComment.mockResolvedValue({
      data: { id: 56, html_url: "u2", created_at: "2026-01-01" },
    });
    mocks.getInstallationOctokit.mockResolvedValue({
      rest: { issues: { createComment: installationCreate } },
    });
    mocks.getUsableDelegatedToken.mockResolvedValue("gho_delegated");
    state.set(fakeDb({ selectQueue: [[{ name: "Raisal" }]] }));
    const result = await createGitHubComment({
      owner: "acme",
      repo: "app",
      number: 7,
      body: "hi",
      userId: "u1",
      installationOctokit: {
        rest: { issues: { createComment: installationCreate } },
      } as never,
    });
    expect(result.author).toBe("github-user");
    expect(installationCreate).not.toHaveBeenCalled();
    expect(mocks.delegatedCreateComment).toHaveBeenCalled();
  });

  it("falls back to the installation when the delegated post fails", async () => {
    mocks.delegatedCreateComment.mockRejectedValue(new Error("token revoked"));
    const installationCreate = vi.fn().mockResolvedValue({
      data: { id: 57, html_url: "u3", created_at: "2026-01-01" },
    });
    mocks.getUsableDelegatedToken.mockResolvedValue("gho_delegated");
    state.set(fakeDb({ selectQueue: [[]] }));
    const result = await createGitHubComment({
      owner: "acme",
      repo: "app",
      number: 7,
      body: "hi",
      userId: "u1",
      fallbackToInstallation: true,
      installationOctokit: {
        rest: { issues: { createComment: installationCreate } },
      } as never,
    });
    expect(result.author).toBe("github-app");
    expect(installationCreate).toHaveBeenCalled();
  });
});

describe("mergeGitHubPullRequest parity", () => {
  it("409s when GitHub reports the merge did not happen", async () => {
    const merge = vi
      .fn()
      .mockResolvedValue({ data: { merged: false, message: "conflict" } });
    mocks.getInstallationOctokit.mockResolvedValue({
      rest: { pulls: { merge } },
    });
    state.set(fakeDb({ query: { repoTable: { first: githubRepo } } }));
    const error = await failureOf(() =>
      mergeGitHubPullRequest({ repoId: "r1", number: 9 }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("conflict");
  });

  it("merges, refreshes the mirror and returns the row", async () => {
    const merge = vi.fn().mockResolvedValue({ data: { merged: true } });
    mocks.getInstallationOctokit.mockResolvedValue({
      rest: { pulls: { merge } },
    });
    mocks.syncGitHubRepo.mockResolvedValue({ issues: 1, pullRequests: 1 });
    mocks.getRepoPullRequest.mockResolvedValue({ number: 9, state: "merged" });
    state.set(fakeDb({ query: { repoTable: { first: githubRepo } } }));
    const result = await mergeGitHubPullRequest({
      repoId: "r1",
      number: 9,
      method: "squash",
    });
    expect(result).toEqual({ number: 9, state: "merged" });
    expect(merge).toHaveBeenCalledWith(
      expect.objectContaining({ merge_method: "squash" }),
    );
    expect(mocks.syncGitHubRepo).toHaveBeenCalledWith("r1");
  });
});
