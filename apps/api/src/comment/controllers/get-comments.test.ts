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

// Swap the legacy database face (db / getDatabase) for the fake while keeping
// schema and friends — the pre- and post-migration call paths share it.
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

import getComments from "./get-comments";

describe("getComments parity", () => {
  beforeEach(() => {
    state.set(
      fakeDb({
        select: [
          {
            id: "c1",
            taskId: "t1",
            userId: "u1",
            content: "hello",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-02T00:00:00Z",
            userName: "Ada",
            userImage: "a.png",
            externalUserName: "ext",
            externalUserAvatar: "e.png",
          },
          {
            id: "c2",
            taskId: "t1",
            userId: null,
            content: "from outside",
            createdAt: "2026-01-03T00:00:00Z",
            updatedAt: "2026-01-03T00:00:00Z",
            userName: null,
            userImage: null,
            externalUserName: "Grace",
            externalUserAvatar: "g.png",
          },
        ],
      }),
    );
  });

  it("maps activity rows into the comment shape with user fallbacks", async () => {
    const comments = await getComments("t1");
    expect(comments).toEqual([
      {
        id: "c1",
        taskId: "t1",
        userId: "u1",
        content: "hello",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-02T00:00:00Z",
        user: { name: "Ada", image: "a.png" },
      },
      {
        id: "c2",
        taskId: "t1",
        userId: null,
        content: "from outside",
        createdAt: "2026-01-03T00:00:00Z",
        updatedAt: "2026-01-03T00:00:00Z",
        user: { name: "Grace", image: "g.png" },
      },
    ]);
  });

  it("falls back to Unknown when neither user nor external name exists", async () => {
    state.set(
      fakeDb({
        select: [
          {
            id: "c3",
            taskId: "t1",
            userId: null,
            content: "?",
            createdAt: "x",
            updatedAt: "x",
            userName: null,
            userImage: null,
            externalUserName: null,
            externalUserAvatar: null,
          },
        ],
      }),
    );
    const comments = await getComments("t1");
    const only = comments[0];
    if (!only) throw new Error("expected one comment");
    expect(only.user.name).toBe("Unknown");
    expect(only.user.image).toBeNull();
  });

  it("returns an empty list when the task has no comments", async () => {
    state.set(fakeDb({ select: [] }));
    expect(await getComments("t1")).toEqual([]);
  });
});
