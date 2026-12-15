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

import { deleteTeamAvatar, getTeamAvatar, saveTeamAvatar } from "./avatar";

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

describe("team avatar parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("saveTeamAvatar stores the avatar and sets the team image", async () => {
    state.set(fakeDb({ returningRows: [{ id: "ta-1" }] }));
    expect(
      await saveTeamAvatar({
        teamId: "t-1",
        contentType: "image/png",
        data: PNG,
      }),
    ).toEqual({ id: "ta-1", url: "/api/team/avatar/ta-1", size: 70 });
  });

  it("saveTeamAvatar fails with the exact decode message", async () => {
    const error = await failureOf(() =>
      saveTeamAvatar({ teamId: "t-1", contentType: "image/gif", data: PNG }),
    );
    expect(error?.message).toBe(
      "Unsupported image type. Upload a PNG, JPEG, or WebP image.",
    );
  });

  it("getTeamAvatar returns the row or null", async () => {
    const row = { id: "ta-1", mimeType: "image/png", size: 70 };
    state.set(fakeDb({ selectQueue: [[row]] }));
    expect(await getTeamAvatar("ta-1")).toEqual(row);
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await getTeamAvatar("missing")).toBeNull();
  });

  it("deleteTeamAvatar clears the team image when a row was removed", async () => {
    state.set(fakeDb({ returningRows: [{ teamId: "t-1" }] }));
    expect(await deleteTeamAvatar("ta-1")).toEqual({ deleted: true });
    state.set(fakeDb({ returningRows: [] }));
    expect(await deleteTeamAvatar("ta-1")).toEqual({ deleted: false });
  });
});
