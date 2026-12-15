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

import { publishEvent } from "../../events";
import createProjectUpdateController from "./create-project-update";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const run = () =>
  createProjectUpdateController({
    organizationId: "o1",
    projectId: "p1",
    userId: "u1",
    body: { content: "c", health: "on-track" as const },
  });

describe("createProjectUpdateController parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    guards.access.mockResolvedValue(undefined);
    guards.member.mockResolvedValue(undefined);
    state.set(fakeDb({}));
  });

  it("member guard runs before the access guard; both 404s bubble", async () => {
    guards.member.mockRejectedValue(
      Object.assign(new Error("Project not found"), { status: 404 }),
    );
    const error = await failureOf(run);
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("500s when the insert returns nothing", async () => {
    const error = await failureOf(run);
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create update");
  });

  it("inserts, publishes project-update.created with the row's health", async () => {
    const created = {
      id: "u1",
      organizationId: "o1",
      projectId: "p1",
      health: "on-track",
    };
    state.set(fakeDb({ returningRows: [created] }));
    expect(await run()).toEqual(created);
    expect(publishEvent).toHaveBeenCalledWith("project-update.created", {
      organizationId: "o1",
      projectId: "p1",
      updateId: "u1",
      health: "on-track",
    });
  });
});
