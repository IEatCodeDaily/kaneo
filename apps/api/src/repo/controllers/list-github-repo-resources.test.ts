import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getGitHubRepoClient: vi.fn(),
}));

vi.mock("./manage-github-repo", () => ({
  getGitHubRepoClient: (...args: unknown[]) =>
    Effect.runPromise(mocks.getGitHubRepoClient(...args)),
  getGitHubRepoClientEffect: mocks.getGitHubRepoClient,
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
  listGitHubRepoPackages,
  listGitHubRepoReleases,
} from "./list-github-repo-resources";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
});

describe("list-github-repo-resources parity", () => {
  it("404s on a missing repo id", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => listGitHubRepoReleases("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Repo not found");
  });

  it("returns empty releases for non-GitHub repos", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ provider: "gitea" }]],
      }),
    );
    expect(await listGitHubRepoReleases("r1")).toEqual([]);
    expect(mocks.getGitHubRepoClient).not.toHaveBeenCalled();
  });

  it("maps live releases and their assets", async () => {
    state.set(fakeDb({ selectQueue: [[{ provider: "github" }]] }));
    const paginate = vi.fn().mockResolvedValue([
      {
        id: 1,
        tag_name: "v1",
        name: "One",
        body: "notes",
        published_at: "2026-01-01",
        created_at: "2026-01-01",
        draft: false,
        prerelease: true,
        html_url: "u1",
        assets: [
          {
            id: 7,
            name: "a.zip",
            size: 10,
            browser_download_url: "d1",
            download_count: 3,
          },
        ],
      },
    ]);
    mocks.getGitHubRepoClient.mockReturnValue(
      Effect.succeed({
        repo: { owner: "acme", name: "app" },
        octokit: { rest: { repos: { listReleases: vi.fn() } }, paginate },
      }),
    );
    const releases = await listGitHubRepoReleases("r1");
    expect(releases).toEqual([
      {
        id: 1,
        tagName: "v1",
        name: "One",
        body: "notes",
        publishedAt: "2026-01-01",
        createdAt: "2026-01-01",
        isDraft: false,
        isPrerelease: true,
        url: "u1",
        assets: [
          {
            id: 7,
            name: "a.zip",
            size: 10,
            downloadUrl: "d1",
            downloadCount: 3,
          },
        ],
      },
    ]);
  });

  it("returns empty packages when both packages endpoints fail", async () => {
    state.set(fakeDb({ selectQueue: [[{ provider: "github" }]] }));
    const paginate = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("no permission"), { status: 404 }),
      );
    mocks.getGitHubRepoClient.mockReturnValue(
      Effect.succeed({
        repo: { owner: "acme", name: "app" },
        octokit: { paginate },
      }),
    );
    expect(await listGitHubRepoPackages("r1")).toEqual([]);
  });
});
