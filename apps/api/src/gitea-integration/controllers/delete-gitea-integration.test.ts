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

import deleteGiteaIntegration from "./delete-gitea-integration";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("deleteGiteaIntegration parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when no integration exists for the board", async () => {
    state.set(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() => deleteGiteaIntegration("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Gitea integration not found");
  });

  it("deletes and reports success", async () => {
    state.set(
      fakeDb({
        query: { integrationTable: { first: { id: "gi1", boardId: "b1" } } },
      }),
    );
    expect(await deleteGiteaIntegration("b1")).toEqual({
      success: true,
      message: "Gitea integration deleted",
    });
  });
});
