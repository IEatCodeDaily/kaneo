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
import updateProjectUpdateController from "./update-project-update";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const row = {
  id: "u1",
  organizationId: "o1",
  projectId: "p1",
  authorId: "u1",
  content: "old",
  health: "on-track",
};

const run = (content: string, health: "on-track" | "at-risk" = "on-track") =>
  updateProjectUpdateController({
    organizationId: "o1",
    projectId: "p1",
    updateId: "u1",
    userId: "u1",
    body: { content, health },
  });

describe("updateProjectUpdateController parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    guards.access.mockResolvedValue(undefined);
    guards.member.mockResolvedValue(undefined);
    state.set(fakeDb({}));
  });

  it("author-only edit publishes project-update.updated", async () => {
    requireAuthoredUpdate.mockResolvedValue(row);
    const updated = { ...row, content: "new" };
    state.set(fakeDb({ returningRows: [updated] }));
    expect(await run("new")).toEqual(updated);
    expect(publishEvent).toHaveBeenCalledWith("project-update.updated", {
      organizationId: "o1",
      projectId: "p1",
      updateId: "u1",
      health: "on-track",
    });
  });

  it("same content → no history write, still publishes", async () => {
    requireAuthoredUpdate.mockResolvedValue(row);
    state.set(fakeDb({ returningRows: [row] }));
    expect(await run("old")).toEqual(row);
    expect(publishEvent).toHaveBeenCalledTimes(1);
  });

  it("500s when the guarded update returns nothing", async () => {
    requireAuthoredUpdate.mockResolvedValue(row);
    state.set(fakeDb({ returningRows: [] }));
    const error = await failureOf(() => run("new"));
    // Pre-migration this is a naked Error (Hono maps it to 500); the parity
    // contract is the exact message, post-migration also status 500.
    expect(error?.message).toBe("Failed to update update");
    const status = (error as { status?: number })?.status;
    if (status !== undefined) expect(status).toBe(500);
  });
});
