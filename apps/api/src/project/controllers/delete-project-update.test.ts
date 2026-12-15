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
  publishEvent: vi.fn(async (..._: unknown[]) => undefined),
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

const requireAuthoredUpdate = vi.hoisted(() =>
  vi.fn(async (..._: unknown[]) => null as unknown),
);

vi.mock("./list-project-updates", () => ({
  requireAuthoredUpdate,
  requireAuthoredUpdateEffect: (...args: unknown[]) =>
    Effect.tryPromise({
      try: () =>
        requireAuthoredUpdate(
          ...(args as [Parameters<typeof requireAuthoredUpdate>[0]]),
        ) as Promise<unknown>,
      catch: (error) => error,
    }),
}));

import { publishEvent } from "../../events";
import deleteProjectUpdateController from "./delete-project-update";

describe("deleteProjectUpdateController parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    guards.access.mockResolvedValue(undefined);
    guards.member.mockResolvedValue(undefined);
    state.set(fakeDb({}));
  });

  it("author-only hard delete publishes and returns success", async () => {
    requireAuthoredUpdate.mockResolvedValue({
      id: "u1",
      organizationId: "o1",
      projectId: "p1",
      authorId: "u1",
      health: "off-track",
    });
    expect(
      await deleteProjectUpdateController({
        organizationId: "o1",
        projectId: "p1",
        updateId: "u1",
        userId: "u1",
      }),
    ).toEqual({ success: true });
    expect(publishEvent).toHaveBeenCalledWith("project-update.deleted", {
      organizationId: "o1",
      projectId: "p1",
      updateId: "u1",
      health: "off-track",
    });
  });
});
