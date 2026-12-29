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

vi.mock("../../resource-access", () => ({
  requireResourcePrivilege: vi.fn(async () => true),
}));

import { requireResourcePrivilege } from "../../resource-access";
import globalSearch from "./global-search";

const taskRow = {
  id: "t1",
  title: "Fix login",
  description: "broken",
  boardId: "b1",
  boardName: "Board",
  boardSlug: "brd",
  organizationId: "o1",
  organizationName: "Org",
  userId: "u1",
  userName: "Author",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  taskNumber: 3,
  priority: "high",
  status: "to-do",
  relevanceScore: 70,
  content: "comment text",
};

describe("globalSearch parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireResourcePrivilege).mockResolvedValue(true);
    state.set(fakeDb({}));
  });

  it("returns an empty result when the user cannot be resolved", async () => {
    const result = await globalSearch({ query: "fix" });
    expect(result).toEqual({ results: [], totalCount: 0, searchQuery: "fix" });
  });

  it("returns an empty result when the user has no organizations", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const result = await globalSearch({
      query: "fix",
      userId: "u1",
      type: "tasks",
    });
    expect(result).toEqual({ results: [], totalCount: 0, searchQuery: "fix" });
  });

  it("maps task rows into ranked results with keywords stripped", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ organizationId: "o1" }], [taskRow]],
      }),
    );
    const result = await globalSearch({
      query: "fix",
      userId: "u1",
      type: "tasks",
    });
    expect(result.totalCount).toBe(1);
    expect(result.searchQuery).toBe("fix");
    expect(result.results[0]).toEqual({
      id: "t1",
      type: "task",
      title: "Fix login",
      reference: "BRD-3",
      context: "Board · Org",
      description: "broken",
      content: "comment text",
      boardId: "b1",
      boardName: "Board",
      boardSlug: "brd",
      organizationId: "o1",
      organizationName: "Org",
      userId: "u1",
      userName: "Author",
      createdAt: taskRow.createdAt,
      relevanceScore: 70,
      taskNumber: 3,
      priority: "high",
      status: "to-do",
      labels: [],
      assignee: { id: "u1", name: "Author", image: null },
    });
    expect(
      result.results[0] as unknown as Record<string, unknown>,
    ).not.toHaveProperty("keywords");
  });

  it("filters out results the user cannot view, checking each board once", async () => {
    vi.mocked(requireResourcePrivilege).mockResolvedValue(false);
    state.set(
      fakeDb({
        selectQueue: [
          [{ organizationId: "o1" }],
          [taskRow, { ...taskRow, id: "t2" }],
        ],
      }),
    );
    const result = await globalSearch({
      query: "fix",
      userId: "u1",
      type: "tasks",
    });
    expect(result.results).toEqual([]);
    expect(result.totalCount).toBe(0);
    expect(requireResourcePrivilege).toHaveBeenCalledTimes(1);
  });

  it("keeps results the user can view", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ organizationId: "o1" }], [taskRow]],
      }),
    );
    const result = await globalSearch({
      query: "fix",
      userId: "u1",
      type: "tasks",
    });
    expect(result.results).toHaveLength(1);
    expect(requireResourcePrivilege).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "o1",
        resourceType: "board",
        resourceId: "b1",
        userId: "u1",
        required: "view",
      }),
    );
  });
});
