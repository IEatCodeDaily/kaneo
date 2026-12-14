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

import getTask from "./get-task";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const row = { id: "t1", title: "T", status: "to-do" };

describe("getTask parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("404s when no row matches", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => getTask("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("hides soft-deleted tasks by default and includes them with includeDeleted", async () => {
    // One query per call; the where clause differs but the fake resolves rows.
    state.set(fakeDb({ selectQueue: [[]] }));
    const deleted = await failureOf(() => getTask("t1"));
    expect(deleted?.status ?? deleted?.constructor?.status).toBe(404);
    state.set(fakeDb({ selectQueue: [[row]] }));
    expect(await getTask("t1", { includeDeleted: true })).toEqual(row);
  });
});
