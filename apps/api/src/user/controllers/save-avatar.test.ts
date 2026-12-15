import { Effect } from "effect";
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

import saveAvatar, { saveAvatarEffect } from "./save-avatar";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("saveAvatar parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("stores the avatar and returns the public shape", async () => {
    state.set(fakeDb({ returningRows: [{ id: "av-1" }] }));
    expect(
      await saveAvatar({ userId: "u-1", contentType: "image/png", data: PNG }),
    ).toEqual({
      id: "av-1",
      url: "/api/user/avatar/av-1",
      size: 70,
    });
  });

  it("fails with the exact store message when no row returns", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() =>
      saveAvatar({ userId: "u-1", contentType: "image/png", data: PNG }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Failed to store avatar");
  });

  it("fails with the exact decode message on an unsupported type", async () => {
    const error = await failureOf(() =>
      saveAvatar({ userId: "u-1", contentType: "image/gif", data: PNG }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Unsupported image type. Upload a PNG, JPEG, or WebP image.",
    );
  });

  it("saveAvatarEffect mirrors the boundary over the Database seam", async () => {
    state.set(fakeDb({ returningRows: [{ id: "av-2" }] }));
    expect(
      await Effect.runPromise(
        saveAvatarEffect({
          userId: "u-1",
          contentType: "image/png",
          data: PNG,
        }),
      ),
    ).toEqual({ id: "av-2", url: "/api/user/avatar/av-2", size: 70 });
  });
});
