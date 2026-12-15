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

const privileges = vi.hoisted(() => new Map<string, string>());
const findProjectTicket = vi.hoisted(() =>
  vi.fn(async (..._: unknown[]) => null as unknown),
);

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

vi.mock("../project-projection", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    findProjectTicket,
    findProjectTicketEffect: (...args: unknown[]) =>
      Effect.tryPromise({
        try: () =>
          findProjectTicket(
            ...(args as [string, string, string, string]),
          ) as Promise<unknown>,
        catch: (error) => error,
      }),
  };
});

import { publishEvent } from "../../events";
import assignProjectTicketMilestone from "./assign-project-ticket-milestone";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const ticket = { id: "t1", projectMilestoneId: "m1" };

const txState = (options: {
  project?: unknown[];
  task?: unknown[];
  membership?: unknown[];
  milestone?: unknown[];
  returningRows?: unknown[];
}) =>
  state.set(
    fakeDb({
      selectQueue: [
        options.project ?? [],
        options.task ?? [],
        options.membership ?? [],
        options.milestone ?? [],
      ],
      returningRows: options.returningRows ?? [],
    }),
  );

describe("assignProjectTicketMilestone parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findProjectTicket.mockResolvedValue(null);
    privileges.clear();
    privileges.set("b1", "edit");
    txState({});
  });

  it("404s when the project or task is missing", async () => {
    txState({ project: [] });
    const project = await failureOf(() =>
      assignProjectTicketMilestone("o1", "p1", "t1", "m1", "u1"),
    );
    expect(project?.status ?? project?.constructor?.status).toBe(404);
    expect(project?.message).toBe("Project not found");

    txState({
      project: [{ organizationId: "o1" }],
      task: [],
    });
    const task = await failureOf(() =>
      assignProjectTicketMilestone("o1", "p1", "t1", "m1", "u1"),
    );
    expect(task?.status ?? task?.constructor?.status).toBe(404);
    expect(task?.message).toBe("Task not found");
  });

  it("404s (no leak) on edit denial or cross-org task", async () => {
    privileges.set("b1", "view");
    txState({
      project: [{ organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
    });
    const denied = await failureOf(() =>
      assignProjectTicketMilestone("o1", "p1", "t1", "m1", "u1"),
    );
    expect(denied?.message).toBe("Task not found");

    privileges.set("b1", "edit");
    txState({
      project: [{ organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o2" }],
    });
    const cross = await failureOf(() =>
      assignProjectTicketMilestone("o1", "p1", "t1", "m1", "u1"),
    );
    expect(cross?.status ?? cross?.constructor?.status).toBe(404);
  });

  it("404s when the ticket membership row is absent", async () => {
    txState({
      project: [{ organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      membership: [],
    });
    const error = await failureOf(() =>
      assignProjectTicketMilestone("o1", "p1", "t1", "m1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Membership not found");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("404s when the requested milestone is not on THIS project", async () => {
    txState({
      project: [{ organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      membership: [{ id: "pt1" }],
      milestone: [],
    });
    const error = await failureOf(() =>
      assignProjectTicketMilestone("o1", "p1", "t1", "m1", "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("assigns atomically, publishes, returns the reloaded projection", async () => {
    txState({
      project: [{ organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      membership: [{ id: "pt1" }],
      milestone: [{ id: "m1" }],
    });
    findProjectTicket.mockResolvedValue(ticket);
    expect(
      await assignProjectTicketMilestone("o1", "p1", "t1", "m1", "u1"),
    ).toEqual(ticket);
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
    expect(findProjectTicket).toHaveBeenCalledWith("o1", "p1", "t1", "u1");
  });

  it("500s when the reload misses", async () => {
    txState({
      project: [{ organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      membership: [{ id: "pt1" }],
    });
    const error = await failureOf(() =>
      assignProjectTicketMilestone("o1", "p1", "t1", null, "u1"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to load scoped ticket");
  });
});
