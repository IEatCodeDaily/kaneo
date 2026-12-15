import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getRepo: vi.fn(),
}));

vi.mock("./get-repo", () => ({
  default: mocks.getRepo,
  getRepo: mocks.getRepo,
  getRepoEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.getRepo(...args)),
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

import listRepoIssues from "./list-repo-issues";
import listRepoPullRequests from "./list-repo-pull-requests";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("list-repo issues/pull-requests parity", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("scope through getRepo and paginate mirrored pull requests", async () => {
    mocks.getRepo.mockResolvedValue({ id: "r1" });
    state.set(
      fakeDb({
        selectQueue: [
          [{ count: 2 }],
          [
            { id: "p1", number: 2 },
            { id: "p2", number: 1 },
          ],
        ],
      }),
    );
    const result = await listRepoPullRequests("r1", "o1", { state: "open" });
    expect(result.data).toHaveLength(2);
    expect(result.pagination).toEqual({
      total: 2,
      page: 1,
      pageSize: 50,
      totalPages: 1,
    });
    expect(mocks.getRepo).toHaveBeenCalledWith("r1", "o1");
  });

  it("list issues with the same pagination contract", async () => {
    mocks.getRepo.mockResolvedValue({ id: "r1" });
    state.set(
      fakeDb({
        selectQueue: [[{ count: 1 }], [{ id: "i1", number: 7 }]],
      }),
    );
    const result = await listRepoIssues("r1", "o1", {
      state: "closed",
      page: 2,
      limit: 25,
    });
    expect(result.data).toEqual([{ id: "i1", number: 7 }]);
    expect(result.pagination).toEqual({
      total: 1,
      page: 2,
      pageSize: 25,
      totalPages: 1,
    });
  });
});
