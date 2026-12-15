import { Effect } from "effect";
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
  listProjectUpdates,
  listProjectUpdatesEffect,
  projectExistsInOrganization,
} from "./project-update-projection";

describe("project-update-projection parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("lists updates, newest first, via both faces", async () => {
    const rows = [
      { id: "u2", createdAt: "2026-02-01" },
      { id: "u1", createdAt: "2026-01-01" },
    ];
    state.set(fakeDb({ selectQueue: [rows] }));
    expect(await listProjectUpdates("o1", "p1")).toEqual(rows);
    expect(
      await Effect.runPromise(listProjectUpdatesEffect("o1", "p1")),
    ).toEqual(rows);
  });

  it("returns [] for a project with zero updates", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await listProjectUpdates("o1", "p1")).toEqual([]);
  });

  it("projectExistsInOrganization mirrors row presence", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "p1" }]] }));
    expect(await projectExistsInOrganization("o1", "p1")).toBe(true);
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(await projectExistsInOrganization("o1", "p2")).toBe(false);
  });
});
