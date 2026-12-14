import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getInstallationOctokit: vi.fn(),
  resolveInstallationId: vi.fn(),
  resolveInstallationIdEffect: vi.fn(),
  publishEvent: vi.fn(),
}));

vi.mock("../../plugins/github/utils/github-app", () => ({
  getInstallationOctokit: mocks.getInstallationOctokit,
}));

vi.mock("../controllers/manage-github-repo", () => ({
  resolveInstallationId: mocks.resolveInstallationId,
  resolveInstallationIdEffect: mocks.resolveInstallationIdEffect,
}));

vi.mock("../../events", () => ({
  publishEvent: mocks.publishEvent,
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

import { syncGitHubIssue, syncGitHubRepo } from "./sync-github-repo";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

// Guard failures were naked Errors (no status) before the migration and 500
// tagged errors after it — accept both so the pins are green on both sides.
const expect500 = (
  error: {
    status?: number;
    constructor?: { status?: number };
  } | null,
) => {
  const status = error?.status ?? error?.constructor?.status;
  expect(status === undefined || status === 500).toBe(true);
};

const githubRepo = {
  id: "r1",
  provider: "github",
  owner: "acme",
  name: "app",
  organizationId: "o1",
};

const octokit = {
  paginate: vi.fn().mockImplementation((route: string) => {
    if (route.includes("/issues")) {
      return Promise.resolve([
        {
          number: 1,
          id: 11,
          title: "I1",
          state: "open",
          user: { login: "r", avatar_url: "a" },
          assignees: [{ login: "x" }],
          labels: [{ name: "bug", color: "f00" }],
          comments: 2,
          html_url: "u1",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-02T00:00:00Z",
          closed_at: null,
        },
      ]);
    }
    return Promise.resolve([
      {
        number: 2,
        id: 22,
        title: "P2",
        state: "closed",
        draft: false,
        user: { login: "r", avatar_url: "a" },
        head: { ref: "feat" },
        base: { ref: "main" },
        labels: [],
        comments: 0,
        html_url: "u2",
        merged_at: "2026-01-03T00:00:00Z",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-03T00:00:00Z",
        closed_at: "2026-01-03T00:00:00Z",
      },
    ]);
  }),
  request: vi.fn().mockResolvedValue({
    data: { additions: 1, deletions: 2, changed_files: 3 },
  }),
};

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
  mocks.resolveInstallationIdEffect.mockReturnValue(Effect.succeed(42));
  mocks.resolveInstallationId.mockResolvedValue(42);
  mocks.getInstallationOctokit.mockResolvedValue(octokit);
});

describe("syncGitHubRepo parity", () => {
  it("500s on a missing repo", async () => {
    state.set(fakeDb({ query: { repoTable: { first: undefined } } }));
    const error = await failureOf(() => syncGitHubRepo("missing"));
    expect500(error);
    expect(error?.message).toBe("Repo not found");
  });

  it("500s on a non-GitHub repo", async () => {
    state.set(
      fakeDb({
        query: { repoTable: { first: { ...githubRepo, provider: "gitea" } } },
      }),
    );
    const error = await failureOf(() => syncGitHubRepo("r1"));
    expect500(error);
    expect(error?.message).toBe("Repo r1 is not a GitHub repo");
  });

  it("mirrors issues and pull requests, then reports counts", async () => {
    state.set(fakeDb({ query: { repoTable: { first: githubRepo } } }));
    const result = await syncGitHubRepo("r1");
    expect(result).toEqual({ issues: 1, pullRequests: 1 });
    expect(octokit.paginate).toHaveBeenCalledWith(
      expect.stringContaining("/issues"),
      expect.objectContaining({ owner: "acme", repo: "app" }),
    );
    expect(mocks.publishEvent).toHaveBeenCalledWith(
      "repo.synced",
      expect.objectContaining({ repoId: "r1", organizationId: "o1" }),
    );
  });

  it("fetches missing diff counts from the PR detail endpoint", async () => {
    state.set(
      fakeDb({
        query: { repoTable: { first: githubRepo } },
        selectQueue: [[]],
      }),
    );
    await syncGitHubRepo("r1");
    expect(octokit.request).toHaveBeenCalledWith(
      expect.stringContaining("/pulls/"),
      expect.objectContaining({ pull_number: 2 }),
    );
  });
});

describe("syncGitHubIssue parity", () => {
  it("upserts one issue and returns its number", async () => {
    const number = await syncGitHubIssue("r1", {
      number: 5,
      title: "T",
      id: 9,
      state: "open",
    });
    expect(number).toBe(5);
  });
});
