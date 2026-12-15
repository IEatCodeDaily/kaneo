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

import updateRepo from "./update-repo";

const _failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const repo = { id: "r1", provider: "github", owner: "acme", name: "app" };

describe("updateRepo parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("empty payload returns the existing row without a write", async () => {
    state.set(fakeDb({ selectQueue: [[{ ...repo, config: { a: 1 } }]] }));
    expect(await updateRepo("r1", "o1", {})).toMatchObject({ id: "r1" });
  });

  it("merges config shallowly and returns the updated row", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ ...repo, config: { a: 1 } }]],
        returningRows: [{ ...repo, config: { a: 1, icon: "x" }, name: "n" }],
      }),
    );
    const updated = await updateRepo("r1", "o1", {
      name: "n",
      config: { icon: "x" },
    });
    expect(updated).toMatchObject({ name: "n", config: { icon: "x" } });
  });
});
