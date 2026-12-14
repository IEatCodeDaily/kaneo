import { Cause, Effect, Exit } from "effect";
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

const privileges = vi.hoisted(() => new Map<string, string>());

vi.mock("../../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getResourcePrivilege: vi.fn(
      async (input: { resourceId: string }) =>
        privileges.get(input.resourceId) ?? "none",
    ),
  };
});

import {
  requireAccessibleProject,
  requireAccessibleProjectEffect,
  requireCurrentOrganizationMember,
  requireCurrentOrganizationMemberEffect,
} from "./update-guards";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

/** Effect face: returns the typed failure, or null on success. */
const effectFailureOf = async (
  program: Effect.Effect<unknown, unknown>,
): Promise<
  | null
  | { status?: number; constructor?: { status?: number }; message?: string }
> => {
  const exit = await Effect.runPromiseExit(program);
  return Exit.isFailure(exit)
    ? (Cause.squash(exit.cause) as {
        status?: number;
        constructor?: { status?: number };
        message?: string;
      })
    : null;
};

describe("update-guards parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    privileges.clear();
    state.set(fakeDb({}));
  });

  it("404s when the project is missing in-org", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      requireAccessibleProject({
        organizationId: "o1",
        projectId: "p1",
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
    state.set(fakeDb({ selectQueue: [[]] }));
    const typed = await effectFailureOf(
      requireAccessibleProjectEffect({
        organizationId: "o1",
        projectId: "p1",
        userId: "u1",
      }),
    );
    expect(typed?.status ?? typed?.constructor?.status).toBe(404);
  });

  it("404s (no leak) when view is denied", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "p1" }]] }));
    privileges.set("p1", "none");
    const error = await failureOf(() =>
      requireAccessibleProject({
        organizationId: "o1",
        projectId: "p1",
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("requires edit (not just view) when edit: true", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "p1" }]] }));
    privileges.set("p1", "view");
    const error = await failureOf(() =>
      requireAccessibleProject({
        organizationId: "o1",
        projectId: "p1",
        userId: "u1",
        edit: true,
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    privileges.set("p1", "edit");
    await expect(
      requireAccessibleProject({
        organizationId: "o1",
        projectId: "p1",
        userId: "u1",
        edit: true,
      }),
    ).resolves.toBeUndefined();
  });

  it("passes when the project is viewable", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "p1" }]] }));
    privileges.set("p1", "view");
    await expect(
      requireAccessibleProject({
        organizationId: "o1",
        projectId: "p1",
        userId: "u1",
      }),
    ).resolves.toBeUndefined();
  });

  it("member guard: 404 when the author is no longer a member", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() =>
      requireCurrentOrganizationMember({
        organizationId: "o1",
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }]] }));
    await expect(
      requireCurrentOrganizationMember({
        organizationId: "o1",
        userId: "u1",
      }),
    ).resolves.toBeUndefined();
    state.set(fakeDb({ selectQueue: [[]] }));
    const typed = await effectFailureOf(
      requireCurrentOrganizationMemberEffect({
        organizationId: "o1",
        userId: "u9",
      }),
    );
    expect(typed?.status ?? typed?.constructor?.status).toBe(404);
  });
});
