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

import createRepo from "./create-repo";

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

const input = {
  organizationId: "o1",
  provider: "github" as const,
  owner: "acme",
  name: "app",
  url: "https://github.test/acme/app",
};

describe("createRepo parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("409 with owner/name message on unique violation", async () => {
    const conflictDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve([]),
          }),
        }),
      }),
      insert: () => ({
        values: () => ({
          returning: () =>
            Promise.reject(Object.assign(new Error("uniq"), { code: "23505" })),
        }),
      }),
    };
    state.set(conflictDb);
    const error = await failureOf(() => createRepo(input));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      "acme/app is already connected to this organization",
    );
  });

  it("inserts with the unique slug and returns the row", async () => {
    state.set(fakeDb({ selectQueue: [[]], returningRows: [repo] }));
    expect(await createRepo(input)).toEqual(repo);
  });
});
