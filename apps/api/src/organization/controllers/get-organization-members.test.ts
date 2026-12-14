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

import getOrganizationMembers from "./get-organization-members";

describe("getOrganizationMembers parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("returns the member rows for the organization", async () => {
    const rows = [
      { id: "u-1", name: "Ada", email: "ada@x.io", image: null, role: "owner" },
    ];
    state.set(fakeDb({ selectQueue: [rows] }));
    expect(await getOrganizationMembers("o-1")).toEqual(rows);
  });
});
