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

const privileges = vi.hoisted(() => new Map<string, string>());

vi.mock("../../resource-access", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getResourcePrivilege: vi.fn(
      async (input: { resourceId: string }) =>
        privileges.get(input.resourceId) ?? "none",
    ),
  };
});

import { publishEvent } from "../../events";
import { removeProjectTicket } from "./remove-project-ticket";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const txState = (options: {
  project?: unknown[];
  task?: unknown[];
  removed?: unknown[];
}) =>
  state.set(
    fakeDb({
      selectQueue: [
        options.project ?? [],
        options.task ?? [],
        options.removed ?? [],
      ],
      returningRows: options.removed ?? [],
    }),
  );

describe("removeProjectTicket parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    privileges.clear();
    privileges.set("b1", "edit");
    txState({});
  });

  it("404s when the project or task is missing", async () => {
    txState({ project: [] });
    const project = await failureOf(() =>
      removeProjectTicket({ projectId: "p1", taskId: "t1", userId: "u1" }),
    );
    expect(project?.status ?? project?.constructor?.status).toBe(404);
    expect(project?.message).toBe("Project not found");

    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [],
    });
    const task = await failureOf(() =>
      removeProjectTicket({ projectId: "p1", taskId: "t1", userId: "u1" }),
    );
    expect(task?.status ?? task?.constructor?.status).toBe(404);
    expect(task?.message).toBe("Task not found");
  });

  it("404s (no leak) on edit denial or cross-org task", async () => {
    privileges.set("b1", "view");
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
    });
    const denied = await failureOf(() =>
      removeProjectTicket({ projectId: "p1", taskId: "t1", userId: "u1" }),
    );
    expect(denied?.message).toBe("Task not found");

    privileges.set("b1", "edit");
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o2" }],
    });
    const cross = await failureOf(() =>
      removeProjectTicket({ projectId: "p1", taskId: "t1", userId: "u1" }),
    );
    expect(cross?.status ?? cross?.constructor?.status).toBe(404);
  });

  it("404s when the membership row is absent (idempotent no-op guard)", async () => {
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      removed: [],
    });
    const error = await failureOf(() =>
      removeProjectTicket({ projectId: "p1", taskId: "t1", userId: "u1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Membership not found");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("deletes only the membership row and publishes", async () => {
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      removed: [{ id: "pt1" }],
    });
    await expect(
      removeProjectTicket({ projectId: "p1", taskId: "t1", userId: "u1" }),
    ).resolves.toBeUndefined();
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });
});
