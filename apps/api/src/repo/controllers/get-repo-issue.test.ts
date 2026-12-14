import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";
import { deferred } from "../../utils/deferred";

const mocks = vi.hoisted(() => ({
  getRepoItemTaskLinks: vi.fn(),
  getGitHubRepoClient: vi.fn(),
}));

vi.mock("./repo-task-links", () => ({
  getRepoItemTaskLinks: mocks.getRepoItemTaskLinks,
  getRepoItemTaskLinksEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getRepoItemTaskLinks(...args)),
}));

vi.mock("./manage-github-repo", () => ({
  getGitHubRepoClient: mocks.getGitHubRepoClient,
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

import { getRepoIssue } from "./get-repo-issue";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const issue = { id: "i1", repoId: "r1", number: 7 };

describe("getRepoIssue parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the mirrored issue is missing", async () => {
    state.set(fakeDb({ query: { repoIssueTable: { first: undefined } } }));
    const error = await failureOf(() => getRepoIssue("r1", 7, "o1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Issue not found");
  });

  it("returns mirror-only detail without an organization context", async () => {
    state.set(fakeDb({ query: { repoIssueTable: { first: issue } } }));
    const result = await getRepoIssue("r1", 7);
    expect(result).toEqual({ ...issue, taskLinks: [] });
    expect(mocks.getRepoItemTaskLinks).not.toHaveBeenCalled();
  });

  it("returns mirror-only detail for non-GitHub repos", async () => {
    const links = [{ id: "l1" }];
    mocks.getRepoItemTaskLinks.mockResolvedValue(links);
    state.set(
      fakeDb({
        query: {
          repoIssueTable: { first: issue },
          repoTable: { first: { id: "r1", provider: "gitea" } },
        },
      }),
    );
    const result = await getRepoIssue("r1", 7, "o1");
    expect(result).toEqual({ ...issue, taskLinks: links });
    expect(mocks.getGitHubRepoClient).not.toHaveBeenCalled();
  });

  it("degrades to the mirror when the GitHub client is unavailable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.getRepoItemTaskLinks.mockResolvedValue([]);
    mocks.getGitHubRepoClient.mockRejectedValue(new Error("no app"));
    state.set(
      fakeDb({
        query: {
          repoIssueTable: { first: issue },
          repoTable: {
            first: { id: "r1", provider: "github", owner: "acme", name: "app" },
          },
        },
      }),
    );
    const result = await getRepoIssue("r1", 7, "o1");
    expect(result).toEqual({ ...issue, taskLinks: [] });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("enriches with live GitHub comments, timeline, relations and milestone", async () => {
    mocks.getRepoItemTaskLinks.mockResolvedValue([]);
    const timelineEvent = {
      source: {
        issue: {
          html_url: "u3",
          number: 4,
          pull_request: { merged_at: "2026-01-02" },
          state: "closed",
          title: "Linked PR",
        },
      },
    };
    const octokit = {
      paginate: vi.fn().mockImplementation((route: string) => {
        if (route.includes("/comments"))
          return Promise.resolve([{ id: 1, body: "c" }]);
        if (route.includes("sub_issues"))
          return Promise.reject(
            Object.assign(new Error("gone"), { status: 404 }),
          );
        return Promise.resolve([timelineEvent]);
      }),
      request: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error("gone"), { status: 404 })),
      rest: {
        issues: {
          get: vi.fn().mockResolvedValue({
            data: {
              milestone: { number: 2, title: "M2" },
              state_reason: "completed",
            },
          }),
        },
      },
    };
    mocks.getGitHubRepoClient.mockResolvedValue({ octokit });
    state.set(
      fakeDb({
        query: {
          repoIssueTable: { first: issue },
          repoTable: {
            first: { id: "r1", provider: "github", owner: "acme", name: "app" },
          },
        },
      }),
    );
    const result = (await getRepoIssue("r1", 7, "o1")) as unknown as {
      github: Record<string, unknown>;
    };
    expect(result.github.comments).toEqual([{ id: 1, body: "c" }]);
    expect(result.github.linkedPullRequests).toEqual([
      {
        number: 4,
        title: "Linked PR",
        url: "u3",
        state: "closed",
        mergedAt: "2026-01-02",
      },
    ]);
    expect(result.github.milestone).toEqual({ number: 2, title: "M2" });
    expect(result.github.stateReason).toBe("completed");
    expect(result.github.parentSupported).toBe(false);
    expect(result.github.subIssues).toEqual([]);
  });

  it("degrades to the mirror when live enrichment fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.getRepoItemTaskLinks.mockResolvedValue([]);
    const octokit = {
      paginate: vi.fn().mockRejectedValue(new Error("rate limited")),
      request: vi.fn(),
      rest: { issues: { get: vi.fn() } },
    };
    mocks.getGitHubRepoClient.mockResolvedValue({ octokit });
    state.set(
      fakeDb({
        query: {
          repoIssueTable: { first: issue },
          repoTable: {
            first: { id: "r1", provider: "github", owner: "acme", name: "app" },
          },
        },
      }),
    );
    const result = await getRepoIssue("r1", 7, "o1");
    expect(result).toEqual({ ...issue, taskLinks: [] });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  // SF1 pin: the four enrichment fetches are independent GitHub round trips
  // that ran under Promise.all pre-migration. `Effect.all` is sequential by
  // default in effect 4.1.7, so without `{ concurrency: "unbounded" }` they
  // serialize (~4x latency). The latch only opens once every branch has
  // STARTED; a sequential run stalls until the fail-fast timer rejects.
  it("fetches the four enrichment sources concurrently", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.getRepoItemTaskLinks.mockResolvedValue([]);
    let arrivals = 0;
    // Node 20 (CI unit runtime) has no Promise.withResolvers — use the shared helper.
    const allStarted = deferred<void>();
    const gated = <T>(value: T): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        arrivals += 1;
        if (arrivals >= 4) allStarted.resolve();
        const timer = setTimeout(
          () => reject(new Error("enrichment branches ran sequentially")),
          500,
        );
        allStarted.promise.then(() => {
          clearTimeout(timer);
          resolve(value);
        });
      });
    const octokit = {
      paginate: vi
        .fn()
        .mockImplementation((route: string) =>
          route.includes("/comments")
            ? gated([{ id: 1, body: "c" }])
            : gated([]),
        ),
      request: vi.fn().mockImplementation(() => gated({ data: {} })),
      rest: {
        issues: { get: vi.fn().mockImplementation(() => gated({ data: {} })) },
      },
    };
    mocks.getGitHubRepoClient.mockResolvedValue({ octokit });
    state.set(
      fakeDb({
        query: {
          repoIssueTable: { first: issue },
          repoTable: {
            first: { id: "r1", provider: "github", owner: "acme", name: "app" },
          },
        },
      }),
    );
    const result = (await getRepoIssue("r1", 7, "o1")) as unknown as {
      github?: Record<string, unknown>;
    };
    expect(arrivals).toBeGreaterThanOrEqual(4);
    expect(result.github).toBeDefined();
    expect(result.github?.comments).toEqual([{ id: 1, body: "c" }]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
