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

vi.mock("../../events", () => ({
  publishEvent: vi.fn(async () => undefined),
}));

import { publishEvent } from "../../events";
import importTasks from "./import-tasks";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const statusRow = (slug: string, statusType: string) => ({
  id: `c-${slug}`,
  slug,
  statusType,
  position: 1,
  isFinal: false,
});

describe("importTasks parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s an unknown board", async () => {
    state.set(fakeDb({ query: { boardTable: { first: undefined } } }));
    const error = await failureOf(() => importTasks("missing", [], "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("imports tasks with claimed numbers, warnings, and events", async () => {
    state.set(
      fakeDb({
        query: {
          boardTable: {
            first: { id: "b1", name: "Board", slug: "board", slug2: undefined },
          },
          columnTable: { first: statusRow("planned", "unstarted") },
        },
        select: [statusRow("planned", "unstarted")],
        returningRows: [{ id: "t1", title: "One" }],
      }),
    );
    const result = await importTasks(
      "b1",
      [
        { title: "One", status: "planned" },
        { title: "Two", status: "weird" },
      ],
      "u1",
    );
    expect(result.project).toEqual({ id: "b1", name: "Board", slug: "board" });
    expect(result.results.total).toBe(2);
    expect(result.results.successful).toBe(2);
    expect(result.results.failed).toBe(0);
    const [first, second] = result.results.tasks;
    if (!first?.success || !second?.success) {
      throw new Error("expected both import rows to succeed");
    }
    expect(first.task).toMatchObject({ id: "t1" });
    expect(second.warnings).toBeDefined();
    expect(publishEvent).toHaveBeenCalledTimes(2);
    expect(publishEvent).toHaveBeenCalledWith(
      "task.created",
      expect.objectContaining({ taskId: "t1", type: "create" }),
    );
  });

  it("collects a per-task failure row and keeps importing the rest", async () => {
    // The insert fails; the per-task catch must isolate it as a row.
    const rows = (values: unknown[]) => {
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      chain.from = self;
      chain.innerJoin = self;
      chain.leftJoin = self;
      chain.where = self;
      chain.set = self;
      chain.orderBy = self;
      chain.limit = () => Promise.resolve(values);
      chain.returning = () => Promise.resolve(values);
      // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
      chain.then = (
        onFulfilled: (value: unknown[]) => unknown,
        onRejected: (reason: unknown) => unknown,
      ) => Promise.resolve(values).then(onFulfilled, onRejected);
      return chain;
    };
    state.set({
      query: new Proxy(
        {},
        {
          get: (_t, table) => ({
            findFirst: () =>
              Promise.resolve(
                table === "boardTable"
                  ? { id: "b1", name: "Board", slug: "board" }
                  : statusRow("planned", "unstarted"),
              ),
          }),
        },
      ),
      update: () => rows([{ lastTaskNumber: 5 }]),
      select: () => rows([statusRow("planned", "unstarted")]),
      insert: () => {
        throw new Error("insert boom");
      },
    });
    const result = await importTasks(
      "b1",
      [{ title: "One", status: "planned" }],
      "u1",
    );
    expect(result.results.total).toBe(1);
    expect(result.results.successful).toBe(0);
    expect(result.results.failed).toBe(1);
    expect(result.results.tasks[0]).toEqual({
      success: false,
      error: "insert boom",
      task: { title: "One", status: "planned" },
    });
    expect(publishEvent).not.toHaveBeenCalled();
  });
});
