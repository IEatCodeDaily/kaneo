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
import completeProjectMilestone from "./complete-project-milestone";
import reopenProjectMilestone from "./reopen-project-milestone";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const milestone = { id: "m1", name: "M1" };

describe("complete/reopen Project Milestone parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getProjectMilestone.mockResolvedValue(null);
    state.set(fakeDb({}));
  });

  it("complete: 404 when guarded update misses and no row exists", async () => {
    const error = await failureOf(() =>
      completeProjectMilestone("o1", "p1", "m1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("complete: guarded update only fires on open milestones (idempotent)", async () => {
    // Update misses (already completed) but the milestone exists → proceeds.
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }]] }));
    getProjectMilestone.mockResolvedValue(milestone);
    expect(await completeProjectMilestone("o1", "p1", "m1", "u1")).toEqual(
      milestone,
    );
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });

  it("complete: 404 when the reload misses", async () => {
    state.set(fakeDb({ returningRows: [{ id: "m1" }] }));
    const error = await failureOf(() =>
      completeProjectMilestone("o1", "p1", "m1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("reopen: 404 when guarded update misses and no row exists", async () => {
    const error = await failureOf(() =>
      reopenProjectMilestone("o1", "p1", "m1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("reopen: guarded update only fires on completed milestones (idempotent)", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }]] }));
    getProjectMilestone.mockResolvedValue(milestone);
    expect(await reopenProjectMilestone("o1", "p1", "m1", "u1")).toEqual(
      milestone,
    );
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });

  it("reopen: 404 when the reload misses", async () => {
    state.set(fakeDb({ returningRows: [{ id: "m1" }] }));
    const error = await failureOf(() =>
      reopenProjectMilestone("o1", "p1", "m1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });
});
