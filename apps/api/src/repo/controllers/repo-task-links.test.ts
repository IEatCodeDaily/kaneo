import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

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
  addRepoItemTaskLink,
  getRepoItemTaskLinks,
  getTaskRepoItemLinks,
  removeRepoItemTaskLink,
} from "./repo-task-links";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const issueRow = { id: "i1", repoId: "r1", number: 7, url: "gh://i/7" };

describe("getRepoItemTaskLinks parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns repo-item links joined to live tasks", async () => {
    const links = [{ id: "l1", taskId: "t1" }];
    state.set(fakeDb({ selectQueue: [links] }));
    expect(await getRepoItemTaskLinks("r1", 7, "issue", "o1")).toEqual(links);
  });

  it("merges integration links for issues and dedupes on taskId", async () => {
    const repoItemLinks = [{ id: "l1", taskId: "t1" }];
    const integrationLinks = [
      { id: "l2", taskId: "t1" },
      { id: "l3", taskId: "t2" },
    ];
    state.set(
      fakeDb({
        selectQueue: [repoItemLinks, integrationLinks],
        query: { repoIssueTable: { first: issueRow } },
      }),
    );
    const merged = await getRepoItemTaskLinks("r1", 7, "issue", "o1");
    expect(merged.map((link) => (link as { id: string }).id)).toEqual([
      "l1",
      "l3",
    ]);
  });

  it("skips the integration lookup when the mirrored issue has no url", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "l1", taskId: "t1" }]],
        query: { repoIssueTable: { first: { id: "i1", url: null } } },
      }),
    );
    expect(await getRepoItemTaskLinks("r1", 7, "issue", "o1")).toEqual([
      { id: "l1", taskId: "t1" },
    ]);
  });

  it("returns pull-request links without the integration lookup", async () => {
    const links = [{ id: "l4", taskId: "t3" }];
    state.set(fakeDb({ selectQueue: [links] }));
    expect(await getRepoItemTaskLinks("r1", 3, "pullRequest", "o1")).toEqual(
      links,
    );
  });
});

describe("getTaskRepoItemLinks parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("maps rows to issue/pull-request items with sync flags", async () => {
    const rows = [
      {
        id: "l1",
        createdAt: "d1",
        syncEnabled: true,
        issue: {
          id: "i1",
          number: 7,
          title: "T",
          state: "open",
          url: "u1",
          repoId: "r1",
        },
        pullRequest: null,
      },
      {
        id: "l2",
        createdAt: "d2",
        syncEnabled: null,
        issue: null,
        pullRequest: {
          id: "p1",
          number: 3,
          title: "P",
          state: "open",
          url: "u2",
          repoId: "r1",
        },
      },
    ];
    state.set(fakeDb({ selectQueue: [rows] }));
    expect(await getTaskRepoItemLinks("t1", "o1")).toEqual([
      {
        id: "l1",
        createdAt: "d1",
        syncEnabled: true,
        itemType: "issues",
        repoId: "r1",
        number: 7,
        title: "T",
        state: "open",
        url: "u1",
      },
      {
        id: "l2",
        createdAt: "d2",
        syncEnabled: false,
        itemType: "pull-requests",
        repoId: "r1",
        number: 3,
        title: "P",
        state: "open",
        url: "u2",
      },
    ]);
  });
});

describe("addRepoItemTaskLink parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the mirrored item is missing", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      addRepoItemTaskLink({
        repoId: "r1",
        number: 7,
        itemType: "issue",
        taskId: "t1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Issue not found");
  });

  it("404s when the task is missing or cross-org", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "i1" }], []] }));
    const error = await failureOf(() =>
      addRepoItemTaskLink({
        repoId: "r1",
        number: 7,
        itemType: "issue",
        taskId: "t1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("returns the freshly created link", async () => {
    const link = { id: "l1" };
    state.set(
      fakeDb({
        selectQueue: [[{ id: "i1" }], [{ id: "t1" }]],
        returningRows: [link],
      }),
    );
    expect(
      await addRepoItemTaskLink({
        repoId: "r1",
        number: 7,
        itemType: "issue",
        taskId: "t1",
        organizationId: "o1",
      }),
    ).toEqual(link);
  });

  it("falls back to the existing link when the insert conflicts", async () => {
    const existing = { id: "l0" };
    state.set(
      fakeDb({
        selectQueue: [[{ id: "i1" }], [{ id: "t1" }], [existing]],
        returningRows: [],
      }),
    );
    expect(
      await addRepoItemTaskLink({
        repoId: "r1",
        number: 7,
        itemType: "pullRequest",
        taskId: "t1",
        organizationId: "o1",
      }),
    ).toEqual(existing);
  });
});

describe("removeRepoItemTaskLink parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the link is missing", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      removeRepoItemTaskLink({
        repoId: "r1",
        number: 7,
        itemType: "issue",
        taskId: "t1",
        organizationId: "o1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task link not found");
  });

  it("removes the link and returns it", async () => {
    const link = { id: "l1" };
    state.set(fakeDb({ selectQueue: [[link]] }));
    expect(
      await removeRepoItemTaskLink({
        repoId: "r1",
        number: 7,
        itemType: "pullRequest",
        taskId: "t1",
        organizationId: "o1",
      }),
    ).toEqual(link);
  });
});
