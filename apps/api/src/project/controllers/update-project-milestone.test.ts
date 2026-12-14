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
import updateProjectMilestone from "./update-project-milestone";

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

describe("updateProjectMilestone parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getProjectMilestone.mockResolvedValue(null);
    state.set(fakeDb({}));
  });

  it("400 on invalid name / rank before any write", async () => {
    for (const input of [
      { name: "   ", rank: 0 },
      { name: "M1", rank: 1.5 },
    ]) {
      const error = await failureOf(() =>
        updateProjectMilestone("o1", "p1", "m1", "u1", input),
      );
      expect(error?.status ?? error?.constructor?.status).toBe(400);
      expect(publishEvent).not.toHaveBeenCalled();
    }
  });

  it("404 when the guarded update misses", async () => {
    const error = await failureOf(() =>
      updateProjectMilestone("o1", "p1", "m1", "u1", { name: "M1", rank: 3 }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("writes metadata, publishes and returns the reloaded milestone", async () => {
    state.set(fakeDb({ returningRows: [{ id: "m1" }] }));
    getProjectMilestone.mockResolvedValue(milestone);
    expect(
      await updateProjectMilestone("o1", "p1", "m1", "u1", {
        name: "M1",
        rank: 3,
        description: "d",
      }),
    ).toEqual(milestone);
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });

  it("404 when the reload misses", async () => {
    state.set(fakeDb({ returningRows: [{ id: "m1" }] }));
    const error = await failureOf(() =>
      updateProjectMilestone("o1", "p1", "m1", "u1", { name: "M1", rank: 0 }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });
});
