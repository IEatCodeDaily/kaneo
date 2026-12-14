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

import deleteRepo from "./delete-repo";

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

describe("deleteRepo parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404 bubbles from getRepo", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const missing = await failureOf(() => deleteRepo("r1", "o1"));
    expect(missing?.status ?? missing?.constructor?.status).toBe(404);
  });

  it("500 on empty delete", async () => {
    state.set(fakeDb({ selectQueue: [[repo]], returningRows: [] }));
    const failed = await failureOf(() => deleteRepo("r1", "o1"));
    expect(failed?.status ?? failed?.constructor?.status).toBe(500);
    expect(failed?.message).toBe("Failed to delete repo");
  });

  it("returns the existing row after delete", async () => {
    state.set(fakeDb({ selectQueue: [[repo]], returningRows: [repo] }));
    expect(await deleteRepo("r1", "o1")).toEqual(repo);
  });
});
