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

import getRepo from "./get-repo";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const repo = { id: "r1", provider: "github", owner: "acme", name: "app" };

describe("getRepo parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when missing or cross-org", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => getRepo("r1", "o1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe(
      "Repo doesn't exist or doesn't belong to the specified organization",
    );
  });

  it("returns the row when in-org", async () => {
    state.set(fakeDb({ selectQueue: [[repo]] }));
    expect(await getRepo("r1", "o1")).toEqual(repo);
  });
});
