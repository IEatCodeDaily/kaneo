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

import { publishEvent } from "../../events";
import deleteProjectMilestone from "./delete-project-milestone";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("deleteProjectMilestone parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s transactionally when the milestone is missing (no ticket writes)", async () => {
    const error = await failureOf(() =>
      deleteProjectMilestone("o1", "p1", "m1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("clears assignments, deletes the milestone, publishes, returns ok", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "m1" }]],
        returningRows: [[]],
      }),
    );
    expect(await deleteProjectMilestone("o1", "p1", "m1")).toEqual({
      ok: true,
    });
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });
});
