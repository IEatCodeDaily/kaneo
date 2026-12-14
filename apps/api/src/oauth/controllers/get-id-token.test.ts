import { beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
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

import getIdToken, { getIdTokenEffect } from "./get-id-token";

describe("getIdToken parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns the custom-provider id_token", async () => {
    state.set(fakeDb({ selectQueue: [[{ idToken: "jwt.payload.sig" }]] }));
    expect(await getIdToken("u-1")).toEqual({ idToken: "jwt.payload.sig" });
  });

  it("returns a null id_token when no custom account exists", async () => {
    expect(await getIdToken("u-1")).toEqual({ idToken: null });
  });

  it("getIdTokenEffect mirrors the boundary over the Database seam", async () => {
    state.set(fakeDb({ selectQueue: [[{ idToken: "jwt.payload.sig" }]] }));
    expect(await Effect.runPromise(getIdTokenEffect("u-1"))).toEqual({
      idToken: "jwt.payload.sig",
    });
  });
});
