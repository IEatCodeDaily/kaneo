import { beforeEach, describe, expect, it, vi } from "vitest";
import { Effect } from "effect";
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

const projection = vi.hoisted(() => ({
  findProjectById: vi.fn(async () => null as unknown),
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
import createProjectController from "./create-project";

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
  name: "Apollo",
  summary: "The Apollo program",
  leadUserId: "u1",
  createdBy: "u1",
  ...extra,
});

describe("createProjectController parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projection.findProjectById.mockResolvedValue(null);
    state.set(fakeDb({}));
  });

  it("400s on invalid status / priority before any write", async () => {
    const status = await failureOf(
      () => createProjectController(input({ status: "warp" })) as Promise<unknown>,
    );
    expect(status?.status ?? status?.constructor?.status).toBe(400);
    expect(status?.message).toBe(
      'Invalid status "warp". Valid values: planned, started, completed, canceled',
    );

    const priority = await failureOf(
      () =>
        createProjectController(
          input({ priority: "hyper" }),
        ) as Promise<unknown>,
    );
    expect(priority?.status ?? priority?.constructor?.status).toBe(400);
    expect(priority?.message).toBe(
      'Invalid priority "hyper". Valid values: no-priority, low, medium, high, urgent',
    );
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("400s on an invalid slug after lead validation", async () => {
    state.set(fakeDb({ selectQueue: [[{ id: "m1" }]] }));
    const error = await failureOf(
      () => createProjectController(input({ slug: "x" })) as Promise<unknown>,
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Invalid project slug");
  });

  it("409s when the canonical slug is reserved", async () => {
    state.set(
      fakeDb({ selectQueue: [[{ id: "m1" }], [{ id: "existing" }]] }),
    );
    const error = await failureOf(
      () =>
        createProjectController(input()) as Promise<unknown>,
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Project slug is already reserved");
  });

  it("409s when an alias slug is reserved", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "m1" }], [], [{ id: "alias" }]],
      }),
    );
    const error = await failureOf(
      () =>
        createProjectController(input()) as Promise<unknown>,
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Project slug is already reserved");
  });

  it("500s when the insert returns nothing", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "m1" }], [], []],
        returningRows: [],
      }),
    );
    const error = await failureOf(
      () =>
        createProjectController(input()) as Promise<unknown>,
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create project");
  });

  it("500s when the created project cannot be reloaded", async () => {
    state.set(
      fakeDb({
        selectQueue: [[{ id: "m1" }], [], []],
        returningRows: [{ id: "p1" }],
      }),
    );
    const error = await failureOf(
      () =>
        createProjectController(input()) as Promise<unknown>,
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to load created project");
  });

  it("creates, publishes project.created, returns the projection", async () => {
    const project = { id: "p1", slug: "apollo" };
    state.set(
      fakeDb({
        selectQueue: [[{ id: "m1" }], [], []],
        returningRows: [{ id: "p1" }],
      }),
    );
    projection.findProjectById.mockResolvedValue(project);
    expect(await createProjectController(input())).toEqual(project);
    expect(publishEvent).toHaveBeenCalledWith("project.created", {
      organizationId: "o1",
      projectId: "p1",
    });
  });
});
