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

vi.mock("../../flag/controllers/get-task-flags", () => ({
  default: vi.fn(async () => []),
}));

import getTaskFlags from "../../flag/controllers/get-task-flags";
import getTasks, { shouldIncludeTaskLabel } from "./get-tasks";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const board = {
  id: "b1",
  name: "Board",
  slug: "board",
  icon: "i",
  description: "d",
  isPublic: true,
  organizationId: "o1",
  defaultAssigneeId: null,
  defaultAssigneeTeamId: null,
  orgPrivilege: null,
  subtaskDepthLimit: null,
};

const task = {
  id: "t1",
  title: "A ticket",
  number: 7,
  status: "planned",
  priority: "low",
  archivedAt: null,
};

const column = {
  id: "c1",
  slug: "planned",
  name: "Planned",
  icon: "i",
  isFinal: false,
  statusType: "unstarted",
  showOnBoard: true,
  position: 1,
};

const dbFor = ({
  integrationFirst = undefined as unknown,
  // The three parallel selects share fakeDb's single pendingRows slot
  // (last write wins), so the label rows ride in the LAST parallel queue
  // entry; the repo-link map skips rows without issue/PR numbers, and the
  // external-link map spreads them with metadata null.
  parallelRows = [] as unknown[],
  parentRelations = [] as unknown[],
}) =>
  fakeDb({
    query: {
      boardTable: { first: board },
      integrationTable: { first: integrationFirst },
    },
    selectQueue: [
      [{ count: 1 }],
      [task],
      // Pre-migration the three link selects share one pendingRows slot (last
      // write wins); post-migration they run sequentially. Label rows in BOTH
      // slots keep either execution order correct: the repo-link map skips
      // rows without issue/PR numbers.
      parallelRows,
      [],
      parallelRows,
      [column],
      parentRelations,
    ],
  });

describe("getTasks parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s an unknown board", async () => {
    state.set(fakeDb({ query: { boardTable: { first: undefined } } }));
    const error = await failureOf(() => getTasks("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("keeps a repo-sourced label only on a repo-synced board", () => {
    expect(shouldIncludeTaskLabel("user", false)).toBe(true);
    expect(shouldIncludeTaskLabel("repo", false)).toBe(false);
    expect(shouldIncludeTaskLabel("repo", true)).toBe(true);
  });

  it("buckets tasks into board columns with labels and parent", async () => {
    state.set(
      dbFor({
        parallelRows: [
          { id: "l1", name: "Bug", color: "red", source: "user", taskId: "t1" },
          {
            id: "l2",
            name: "synced",
            color: "blue",
            source: "repo",
            taskId: "t1",
          },
        ],
        parentRelations: [
          {
            childId: "t1",
            parentId: "p1",
            parentNumber: 5,
            parentTitle: "Parent",
            parentStatus: "planned",
          },
        ],
      }),
    );
    const result = await getTasks("b1");
    expect(result.data.id).toBe("b1");
    expect(result.data.columns).toHaveLength(1);
    const [firstColumn] = result.data.columns;
    expect(firstColumn?.tasks[0]).toMatchObject({
      id: "t1",
      // The board has no github integration, so the repo-sourced label is hidden.
      labels: [{ id: "l1", name: "Bug" }],
      parentTask: { id: "p1", number: 5 },
      flags: [],
      // Rows without issue/PR numbers must not become dangling "#0" links.
      repoLinks: [],
    });
    // plannedTasks only counts off-board statuses; the sole column is on-board.
    expect(result.data.plannedTasks).toEqual([]);
    expect(result.data.backlogColumns).toEqual([]);
    expect(result.pagination).toEqual({
      total: 1,
      page: 1,
      pageSize: 1,
      totalPages: 1,
    });
    expect(getTaskFlags).toHaveBeenCalledWith(["t1"]);
  });
});
