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

import deleteAvatar from "./delete-avatar";

describe("deleteAvatar parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("reports deleted when a row was removed", async () => {
    state.set(fakeDb({ returningRows: [{ id: "av-1" }] }));
    expect(await deleteAvatar("u-1")).toEqual({ deleted: true });
  });

  it("reports not-deleted when no avatar existed", async () => {
    expect(await deleteAvatar("u-1")).toEqual({ deleted: false });
  });
});
