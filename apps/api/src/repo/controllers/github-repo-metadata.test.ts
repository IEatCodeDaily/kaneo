import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getGitHubRepoClient: vi.fn(),
  listGitHubMilestones: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  getGitHubRepoClient: (...args: unknown[]) =>
    Effect.runPromise(mocks.getGitHubRepoClient(...args)),
  getGitHubRepoClientEffect: mocks.getGitHubRepoClient,
}));

vi.mock("./github-issue-management", () => ({
  listGitHubMilestones: mocks.listGitHubMilestones,
  listGitHubMilestonesEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.listGitHubMilestones(...args)),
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

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
});

describe("getGitHubRepoMetadata parity", () => {
  it("resolves to empty metadata for missing or non-GitHub repos", async () => {
    const { getGitHubRepoMetadata } = await import("./github-repo-metadata");
    state.set(fakeDb({ query: { repoTable: { first: undefined } } }));
    expect(await getGitHubRepoMetadata("r1")).toEqual({
      labels: [],
      assignableUsers: [],
      milestones: [],
    });
    state.set(
      fakeDb({
        query: { repoTable: { first: { id: "r1", provider: "gitea" } } },
      }),
    );
    expect(await getGitHubRepoMetadata("r1")).toEqual({
      labels: [],
      assignableUsers: [],
      milestones: [],
    });
    expect(mocks.getGitHubRepoClient).not.toHaveBeenCalled();
  });

  it("aggregates live labels, assignees and milestones", async () => {
    const paginate = vi
      .fn()
      .mockImplementation((route: string) =>
        route.includes("labels")
          ? Promise.resolve([
              { name: "bug", color: "f00", description: null },
            ])
          : Promise.resolve([
              { login: "r", avatar_url: "a" },
            ]),
      );
    mocks.getGitHubRepoClient.mockReturnValue(
      Effect.succeed({
        repo: { owner: "acme", name: "app" },
        octokit: { paginate },
      }),
    );
    mocks.listGitHubMilestones.mockResolvedValue([
      { number: 2, title: "M2", state: "open", due_on: "2026-02-01" },
    ]);
    state.set(
      fakeDb({
        selectQueue: [[{ provider: "github" }]],
      }),
    );

    const { getGitHubRepoMetadata } = await import("./github-repo-metadata");
    expect(await getGitHubRepoMetadata("r1")).toEqual({
      labels: [{ name: "bug", color: "f00", description: null }],
      assignableUsers: [{ login: "r", avatarUrl: "a" }],
      milestones: [
        { number: 2, title: "M2", state: "open", dueOn: "2026-02-01" },
      ],
    });
  });
});
