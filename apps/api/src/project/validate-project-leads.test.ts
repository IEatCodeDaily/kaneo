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

import { validateProjectLeads } from "./validate-project-leads";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("validateProjectLeads parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("400s when the lead is not an organization member", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      validateProjectLeads({ organizationId: "o1", leadUserId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Project lead must be an active member of the organization",
    );
  });

  it("400s when the lead team is in another organization", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }], []] }));
    const error = await failureOf(() =>
      validateProjectLeads({
        organizationId: "o1",
        leadUserId: "u1",
        leadTeamId: "t1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Project lead team must belong to the organization",
    );
  });

  it("passes when the member exists and the team belongs to the org", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }], [{ id: "t1" }]] }));
    await expect(
      validateProjectLeads({
        organizationId: "o1",
        leadUserId: "u1",
        leadTeamId: "t1",
      }),
    ).resolves.toBeUndefined();
  });

  it("skips the team check without a leadTeamId", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }]] }));
    await expect(
      validateProjectLeads({ organizationId: "o1", leadUserId: "u1" }),
    ).resolves.toBeUndefined();
  });
});
