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

import listOrganizations from "./list-organizations";

describe("listOrganizations parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("scopes agent keys to their metadata organization (no role column)", async () => {
    const row = { id: "o-1", name: "N", slug: "n", logo: null };
    state.set(fakeDb({ selectQueue: [[row]] }));
    expect(
      await listOrganizations("u-1", {
        type: "agent",
        organizationId: "o-1",
      }),
    ).toEqual([row]);
  });

  it("parses raw-JSON-string metadata the same as objects", async () => {
    const row = { id: "o-1", name: "N", slug: "n", logo: null };
    state.set(fakeDb({ selectQueue: [[row]] }));
    expect(
      await listOrganizations("u-1", '{"type":"agent","organizationId":"o-1"}'),
    ).toEqual([row]);
  });

  it("lists memberships for user keys (role column present)", async () => {
    const row = { id: "o-2", name: "M", slug: "m", logo: null, role: "owner" };
    state.set(fakeDb({ selectQueue: [[row]] }));
    expect(await listOrganizations("u-1", null)).toEqual([row]);
  });

  it("ignores garbage metadata and falls back to memberships", async () => {
    const row = { id: "o-2", name: "M", slug: "m", logo: null, role: "owner" };
    state.set(fakeDb({ selectQueue: [[row]] }));
    expect(await listOrganizations("u-1", "not json")).toEqual([row]);
  });
});
