import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

vi.mock("../task/controllers/purge-trashed-tasks", async () => {
  const { Effect } = await import("effect");
  return {
    purgeTrashedTasksEffect: vi.fn(() => Effect.succeed({ purgedCount: 3 })),
    purgeTrashedTasks: vi.fn(async () => ({ purgedCount: 3 })),
    default: vi.fn(async () => ({ purgedCount: 3 })),
  };
});

import { purgeTrashedTasksEffect } from "../task/controllers/purge-trashed-tasks";
import { purgeExpiredTrashedTasks } from "./purge-trashed-tasks";

describe("purgeExpiredTrashedTasks parity", () => {
  beforeEach(() => {
    vi.mocked(purgeTrashedTasksEffect).mockClear();
    vi.mocked(purgeTrashedTasksEffect).mockImplementation(
      () =>
        Effect.succeed({ purgedCount: 3 }) as unknown as ReturnType<
          typeof purgeTrashedTasksEffect
        >,
    );
    state.set(fakeDb({}));
  });

  it("runs the purge task and resolves", async () => {
    await expect(purgeExpiredTrashedTasks()).resolves.toBeUndefined();
    expect(purgeTrashedTasksEffect).toHaveBeenCalledTimes(1);
  });

  it("keeps the schedule alive when the purge fails", async () => {
    vi.mocked(purgeTrashedTasksEffect).mockReturnValueOnce(
      Effect.fail(new Error("purge failed")) as unknown as ReturnType<
        typeof purgeTrashedTasksEffect
      >,
    );
    await expect(purgeExpiredTrashedTasks()).resolves.toBeUndefined();
  });
});
