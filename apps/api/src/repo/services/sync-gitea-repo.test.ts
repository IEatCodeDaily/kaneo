import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  publishEvent: vi.fn(),
  syncGitHubRepoEffect: vi.fn(),
}));

vi.mock("../../events", () => ({ publishEvent: mocks.publishEvent }));
vi.mock("./sync-github-repo", () => ({
  syncGitHubRepoEffect: mocks.syncGitHubRepoEffect,
  // Pre-migration the router awaits this Promise boundary; post-migration it
  // consumes the Effect twin. Both delegate to one spy so the pin holds.
  syncGitHubRepo: (...args: unknown[]) => {
    mocks.syncGitHubRepoEffect(...args);
    return Promise.resolve({ issues: 0, pullRequests: 0 });
  },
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

import { syncGiteaRepo, syncRepo } from "./sync-gitea-repo";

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

const giteaRepo = {
  id: "r1",
  provider: "gitea",
  owner: "acme",
  name: "app",
  organizationId: "o1",
  config: { baseUrl: "https://git.example.com/", accessToken: "gt_x" },
};

const giteaItem = {
  number: 3,
  id: 33,
  title: "G1",
  body: "b",
  state: "open",
  user: { login: "r", avatar_url: "a" },
  assignees: [{ login: "x" }],
  labels: [{ name: "bug", color: "f00" }],
  comments: 1,
  html_url: "u3",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  closed_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.stubGlobal("fetch", mocks.fetch);
  state.set(fakeDb({}));
  mocks.fetch.mockImplementation(async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => [giteaItem],
  }));
  mocks.syncGitHubRepoEffect.mockReturnValue(
    Effect.succeed({ issues: 0, pullRequests: 0 }),
  );
});

describe("syncGiteaRepo parity", () => {
  it("500s on a missing repo", async () => {
    state.set(fakeDb({ query: { repoTable: { first: undefined } } }));
    const error = await failureOf(() => syncGiteaRepo("missing"));
    expect500(error);
    expect(error?.message).toBe("Repo not found");
  });

  it("500s on a non-Gitea repo", async () => {
    state.set(
      fakeDb({
        query: { repoTable: { first: { ...giteaRepo, provider: "github" } } },
      }),
    );
    const error = await failureOf(() => syncGiteaRepo("r1"));
    expect500(error);
    expect(error?.message).toBe("Repo r1 is not a Gitea repo");
  });

  it("500s when baseUrl or accessToken are missing from config", async () => {
    state.set(
      fakeDb({
        query: {
          repoTable: { first: { ...giteaRepo, config: { baseUrl: "x" } } },
        },
      }),
    );
    const error = await failureOf(() => syncGiteaRepo("r1"));
    expect500(error);
    expect(error?.message).toBe(
      "Repo acme/app is missing baseUrl or accessToken in config",
    );
  });

  it("mirrors issues and pull requests via the paginated REST API", async () => {
    state.set(fakeDb({ query: { repoTable: { first: giteaRepo } } }));
    const result = await syncGiteaRepo("r1");
    expect(result).toEqual({ issues: 1, pullRequests: 1 });
    expect(mocks.fetch).toHaveBeenCalledWith(
      expect.stringContaining("git.example.com/api/v1/repos/acme/app/issues"),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "token gt_x" }),
      }),
    );
    expect(mocks.publishEvent).toHaveBeenCalledWith(
      "repo.synced",
      expect.objectContaining({ repoId: "r1" }),
    );
  });
});

describe("syncRepo parity", () => {
  it("500s on a missing repo", async () => {
    state.set(fakeDb({ query: { repoTable: { first: undefined } } }));
    const error = await failureOf(() => syncRepo("missing"));
    expect500(error);
    expect(error?.message).toBe("Repo not found");
  });

  it("routes Gitea repos to the Gitea sync", async () => {
    state.set(fakeDb({ query: { repoTable: { first: giteaRepo } } }));
    const result = await syncRepo("r1");
    expect(result).toEqual({ issues: 1, pullRequests: 1 });
    expect(mocks.syncGitHubRepoEffect).not.toHaveBeenCalled();
  });

  it("routes everything else to the GitHub sync", async () => {
    state.set(
      fakeDb({
        query: { repoTable: { first: { ...giteaRepo, provider: "github" } } },
      }),
    );
    await syncRepo("r1");
    expect(mocks.syncGitHubRepoEffect).toHaveBeenCalledWith("r1");
  });
});
