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

vi.mock("../../storage/cleanup-assets", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getTaskAssetKeys: vi.fn(async () => []),
    deleteS3Keys: vi.fn(async () => undefined),
  };
});

import purgeTrashedTasks, {
  DEFAULT_TRASH_RETENTION_DAYS,
} from "./purge-trashed-tasks";

const thenableRows = (rows: unknown[]) => {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.from = self;
  chain.innerJoin = self;
  chain.where = self;
  chain.set = self;
  chain.returning = () => {
    const p = Promise.resolve(rows) as Promise<unknown[]> & {
      execute: () => Promise<unknown[]>;
    };
    p.execute = () => p;
    return p;
  };
  // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
  chain.then = (
    onFulfilled: (value: unknown[]) => unknown,
    onRejected: (reason: unknown) => unknown,
  ) => Promise.resolve(rows).then(onFulfilled, onRejected);
  return chain;
};

/** In-memory db whose raw execute carries the org rows (driver face). */
const purgeDb = (deletedRows: unknown[]) => ({
  execute: async () => [
    { id: "o1", retention_days: DEFAULT_TRASH_RETENTION_DAYS },
  ],
  select: () => thenableRows([{ id: "t1" }]),
  delete: () => thenableRows(deletedRows),
});

describe("purgeTrashedTasks parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("purges nothing when no organizations exist", async () => {
    await expect(purgeTrashedTasks()).resolves.toEqual({
      purgedCount: 0,
      purgedTaskIds: [],
    });
  });

  it("hard-deletes expired tasks and reports them", async () => {
    state.set(purgeDb([{ id: "t1" }]));
    await expect(purgeTrashedTasks({ now: new Date(0) })).resolves.toEqual({
      purgedCount: 1,
      purgedTaskIds: ["t1"],
    });
  });

  it("counts only tasks the delete actually removed", async () => {
    state.set(purgeDb([]));
    await expect(purgeTrashedTasks({ now: new Date(0) })).resolves.toEqual({
      purgedCount: 0,
      purgedTaskIds: [],
    });
  });
});
