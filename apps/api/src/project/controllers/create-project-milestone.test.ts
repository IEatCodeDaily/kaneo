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

const getProjectMilestone = vi.hoisted(() =>
  vi.fn(async (..._: unknown[]) => null as unknown),
);

vi.mock("../project-projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getProjectMilestone,
    getProjectMilestoneEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          getProjectMilestone(
            ...(args as [string, string, string, string]),
          ) as Promise<unknown>,
        catch: (error) => error,
      }),
  };
});

import { publishEvent } from "../../events";
import createProjectMilestone from "./create-project-milestone";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const milestone = { id: "m1", name: "M1", progress: { percent: null } };

describe("createProjectMilestone parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getProjectMilestone.mockResolvedValue(null);
    state.set(fakeDb({}));
  });

  it("create: 400 on invalid name before any write", async () => {
    const error = await failureOf(() =>
      createProjectMilestone("o1", "p1", "u1", { name: "   " }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Milestone name is required");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("create: 500 when the insert returns no row", async () => {
    const error = await failureOf(() =>
      createProjectMilestone("o1", "p1", "u1", { name: "M1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create milestone");
  });

  it("create: publishes project.updated and returns the reloaded milestone", async () => {
    state.set(fakeDb({ returningRows: [{ id: "m1" }] }));
    getProjectMilestone.mockResolvedValue(milestone);
    expect(
      await createProjectMilestone("o1", "p1", "u1", { name: "M1" }),
    ).toEqual(milestone);
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
    expect(getProjectMilestone).toHaveBeenCalledWith("o1", "p1", "m1", "u1");
  });

  it("create: 500 when the reload misses", async () => {
    state.set(fakeDb({ returningRows: [{ id: "m1" }] }));
    const error = await failureOf(() =>
      createProjectMilestone("o1", "p1", "u1", { name: "M1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to load milestone");
  });
});
