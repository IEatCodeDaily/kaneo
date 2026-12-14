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

import {
  areReposEnabled,
  assertReposEnabled,
} from "./require-repos-enabled";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("require-repos-enabled parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("areReposEnabled: false for empty id or unset flag, true when on", async () => {
    expect(await areReposEnabled("")).toBe(false);
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await areReposEnabled("o1")).toBe(false);
    state.set(fakeDb({ selectQueue: [[{ reposEnabled: true }]] }));
    expect(await areReposEnabled("o1")).toBe(true);
  });

  it("assertReposEnabled: 400 on empty id, 404 (no leak) when disabled", async () => {
    const empty = await failureOf(() => assertReposEnabled(""));
    expect(empty?.status ?? empty?.constructor?.status).toBe(400);
    expect(empty?.message).toBe("Organization ID could not be determined");

    state.set(fakeDb({ selectQueue: [[]] }));
    const disabled = await failureOf(() => assertReposEnabled("o1"));
    expect(disabled?.status ?? disabled?.constructor?.status).toBe(404);
    expect(disabled?.message).toBe(
      "Repos is not enabled for this organization",
    );

    state.set(fakeDb({ selectQueue: [[{ reposEnabled: true }]] }));
    await expect(assertReposEnabled("o1")).resolves.toBeUndefined();
  });
});
