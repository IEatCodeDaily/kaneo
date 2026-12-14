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
  isFollowingTask,
  default as setTaskFollowing,
} from "./set-task-following";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("setTaskFollowing parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("404s an unknown task", async () => {
    state.set(fakeDb({ select: [] }));
    const error = await failureOf(() =>
      setTaskFollowing({ taskId: "missing", userId: "u1", following: true }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("follows idempotently and returns the resulting state", async () => {
    state.set(fakeDb({ select: [{ id: "t1" }] }));
    await expect(
      setTaskFollowing({ taskId: "t1", userId: "u1", following: true }),
    ).resolves.toEqual({ taskId: "t1", following: true });
  });

  it("unfollows silently and returns the resulting state", async () => {
    state.set(fakeDb({ select: [{ id: "t1" }] }));
    await expect(
      setTaskFollowing({ taskId: "t1", userId: "u1", following: false }),
    ).resolves.toEqual({ taskId: "t1", following: false });
  });

  it("reports whether the user follows the task", async () => {
    state.set(fakeDb({ select: [{ id: "f1" }] }));
    expect(await isFollowingTask({ taskId: "t1", userId: "u1" })).toBe(true);
    state.set(fakeDb({ select: [] }));
    expect(await isFollowingTask({ taskId: "t1", userId: "u1" })).toBe(false);
  });
});
