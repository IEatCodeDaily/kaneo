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

import {
  getVisibilityDefaults,
  updateVisibilityDefaults,
} from "./visibility-defaults";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("visibility-defaults parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns the org default and the resource-type list", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ defaultResourcePrivilege: "view" }]] }),
    );
    expect(await getVisibilityDefaults("o-1")).toEqual({
      defaultResourcePrivilege: "view",
      resourceTypes: ["board", "repo", "table", "project", "initiative"],
    });
  });

  it("404s with the exact message when the organization does not exist", async () => {
    const error = await failureOf(() => getVisibilityDefaults("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Organization not found");
  });

  it("updates and re-reads the defaults", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ defaultResourcePrivilege: "manage" }]],
        returningRows: [{ id: "o-1" }],
      }),
    );
    expect(
      await updateVisibilityDefaults("o-1", {
        defaultResourcePrivilege: "manage",
      }),
    ).toEqual({
      defaultResourcePrivilege: "manage",
      resourceTypes: ["board", "repo", "table", "project", "initiative"],
    });
  });

  it("404s when the update affects no rows", async () => {
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() =>
      updateVisibilityDefaults("missing", { defaultResourcePrivilege: "view" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Organization not found");
  });
});
