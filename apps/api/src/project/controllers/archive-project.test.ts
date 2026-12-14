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

const findProjectById = vi.hoisted(() =>
  vi.fn(async () => null as unknown),
);

vi.mock("../project-projection", () => ({ findProjectById }));

import { publishEvent } from "../../events";
import archiveProject from "./archive-project";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("archiveProject parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findProjectById.mockResolvedValue(null);
    state.set(fakeDb({}));
  });

  it("404s when the project is not in the organization", async () => {
    state.set(fakeDb({ selectQueue: [[]] }));
    const error = await failureOf(() => archiveProject("p1", "o1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("archives and returns the reloaded project", async () => {
    const project = { id: "p1", name: "P", archivedAt: "2026-01-01" };
    findProjectById.mockResolvedValue(project);
    state.set(fakeDb({ selectQueue: [[{ id: "p1" }]] }));
    expect(await archiveProject("p1", "o1", "u1")).toEqual(project);
    expect(publishEvent).toHaveBeenCalledWith("project.archived", {
      organizationId: "o1",
      projectId: "p1",
    });
  });

  it("500s when the reloaded project is missing", async () => {
    findProjectById.mockResolvedValue(null);
    state.set(fakeDb({ selectQueue: [[{ id: "p1" }]] }));
    const error = await failureOf(() => archiveProject("p1", "o1", "u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to load archived project");
  });
});
