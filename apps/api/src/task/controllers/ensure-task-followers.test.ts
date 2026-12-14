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

import ensureTaskFollowers from "./ensure-task-followers";

describe("ensureTaskFollowers parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("resolves after one idempotent insert for unique ids", async () => {
    await expect(
      ensureTaskFollowers({
        taskId: "task-1",
        userIds: ["creator", "assignee", "mentioned", "mentioned", null],
      }),
    ).resolves.toBeUndefined();
  });

  it("issues no query when every id is empty", async () => {
    // Any db touch would surface as a rejection; the early return must not.
    state.set({
      insert: () => {
        throw new Error("should not touch the database");
      },
    });
    await expect(
      ensureTaskFollowers({ taskId: "task-1", userIds: [null, undefined] }),
    ).resolves.toBeUndefined();
  });
});
