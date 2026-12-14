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

import getTeamAvatar from "./get-team-avatar";

describe("getTeamAvatar (controllers) parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns the avatar row", async () => {
    const row = { id: "ta-1", mimeType: "image/png", size: 70 };
    state.set(fakeDb({ selectQueue: [[row]] }));
    expect(await getTeamAvatar("ta-1")).toEqual(row);
  });

  it("returns null when the avatar does not exist", async () => {
    expect(await getTeamAvatar("missing")).toBeNull();
  });
});
