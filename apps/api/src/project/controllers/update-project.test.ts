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

const projection = vi.hoisted(() => ({
  findProjectById: vi.fn(async (..._: unknown[]) => null as unknown),
}));

vi.mock("../project-projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    findProjectById: projection.findProjectById,
    findProjectByIdEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          projection.findProjectById(
            ...(args as [string, string, string]),
          ) as Promise<unknown>,
        catch: (error) => error,
      }),
  };
});

import { publishEvent } from "../../events";
import updateProject from "./update-project";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const input = (extra: Record<string, unknown> = {}) => ({
  organizationId: "o1",
  updatedBy: "u1",
  name: "Apollo",
  summary: "The Apollo program",
  status: "started",
  priority: null,
  icon: null,
  color: null,
  description: null,
  successCriteria: null,
  leadUserId: "u1",
  leadTeamId: null,
  startDate: null,
  targetDate: null,
  orgPrivilege: null,
  ...extra,
});

describe("updateProject parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projection.findProjectById.mockResolvedValue(null);
    state.set(fakeDb({}));
  });

  it("400s on invalid status / priority before any write", async () => {
    const status = await failureOf(() =>
      updateProject("p1", input({ status: "warp" })),
    );
    expect(status?.status ?? status?.constructor?.status).toBe(400);
    expect(status?.message).toContain("Invalid status");

    const priority = await failureOf(() =>
      updateProject("p1", input({ priority: "hyper" })),
    );
    expect(priority?.status ?? priority?.constructor?.status).toBe(400);
    expect(priority?.message).toContain("Invalid priority");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("404s when the project is missing in-org", async () => {
    // Lead-membership select first, then the project select.
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }], []] }));
    const error = await failureOf(() => updateProject("p1", input()));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("500s when the reload misses", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }], [{ id: "p1" }]] }));
    const error = await failureOf(() => updateProject("p1", input()));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to load updated project");
  });

  it("writes, publishes project.updated, returns the projection", async () => {
    const project = { id: "p1", name: "Apollo" };
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }], [{ id: "p1" }]] }));
    projection.findProjectById.mockResolvedValue(project);
    expect(await updateProject("p1", input())).toEqual(project);
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });
});
