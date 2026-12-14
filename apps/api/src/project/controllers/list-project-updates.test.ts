import { Effect } from "effect";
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

vi.mock("../../events", () => ({
  publishEvent: vi.fn(async () => undefined),
}));

const guards = vi.hoisted(() => ({
  access: vi.fn(async (..._: unknown[]) => undefined),
  member: vi.fn(async (..._: unknown[]) => undefined),
}));

vi.mock("./update-guards", () => ({
  requireAccessibleProject: guards.access,
  requireCurrentOrganizationMember: guards.member,
  requireAccessibleProjectEffect: (...args: unknown[]) =>
    Effect.tryPromise({
      try: () =>
        guards.access(
          ...(args as [Parameters<typeof guards.access>[0]]),
        ) as Promise<unknown>,
      catch: (error) => error,
    }),
  requireCurrentOrganizationMemberEffect: (...args: unknown[]) =>
    Effect.tryPromise({
      try: () =>
        guards.member(
          ...(args as [Parameters<typeof guards.member>[0]]),
        ) as Promise<unknown>,
      catch: (error) => error,
    }),
}));

import listProjectUpdatesController from "./list-project-updates";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("listProjectUpdatesController parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    guards.access.mockResolvedValue(undefined);
    state.set(fakeDb({}));
  });

  it("passes the access guard and returns [] on zero rows", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    expect(
      await listProjectUpdatesController({
        organizationId: "o1",
        projectId: "p1",
        userId: "u1",
      }),
    ).toEqual([]);
    expect(guards.access).toHaveBeenCalledWith({
      organizationId: "o1",
      projectId: "p1",
      userId: "u1",
    });
  });

  it("bubbles the guard's no-leak 404 untouched", async () => {
    guards.access.mockRejectedValue(
      Object.assign(new Error("Project not found"), { status: 404 }),
    );
    const error = await failureOf(() =>
      listProjectUpdatesController({
        organizationId: "o1",
        projectId: "p1",
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });
});
