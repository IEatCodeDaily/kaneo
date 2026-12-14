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
import { addProjectTicket } from "./add-project-ticket";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const ticket = { id: "t1", key: "eng-1" };

const txState = (options: {
  project?: unknown[] | null;
  task?: unknown[] | null;
  existing?: unknown[];
  milestone?: unknown[] | null;
  returningRows?: unknown[];
}) =>
  state.set(
    fakeDb({
      selectQueue: [
        options.project === null ? [] : (options.project ?? []),
        options.task === null ? [] : (options.task ?? []),
        options.existing ?? [],
        options.milestone === null ? [] : (options.milestone ?? []),
      ],
      returningRows: options.returningRows ?? [],
    }),
  );

describe("addProjectTicket parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findProjectTicket.mockResolvedValue(null);
    privileges.clear();
    privileges.set("b1", "edit");
    txState({});
  });

  it("404s when the project is missing", async () => {
    txState({ project: [] });
    const error = await failureOf(() =>
      addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: undefined,
        projectMilestoneId: null,
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("404s when the task is missing", async () => {
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [],
    });
    const error = await failureOf(() =>
      addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: undefined,
        projectMilestoneId: null,
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("404s (never 403) when board edit is denied or orgs differ", async () => {
    privileges.set("b1", "view");
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
    });
    const denied = await failureOf(() =>
      addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: undefined,
        projectMilestoneId: null,
        userId: "u1",
      }),
    );
    expect(denied?.status ?? denied?.constructor?.status).toBe(404);
    expect(denied?.message).toBe("Task not found");

    privileges.set("b1", "edit");
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o2" }],
    });
    const cross = await failureOf(() =>
      addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: undefined,
        projectMilestoneId: null,
        userId: "u1",
      }),
    );
    expect(cross?.status ?? cross?.constructor?.status).toBe(404);
  });

  it("409s when the ticket is already scoped", async () => {
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      existing: [{ id: "pt1" }],
    });
    const error = await failureOf(() =>
      addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: undefined,
        projectMilestoneId: null,
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("Ticket is already scoped to a Project");
  });

  it("404s when the requested milestone is not on the project", async () => {
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      existing: [],
      milestone: [],
    });
    const error = await failureOf(() =>
      addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: 2,
        projectMilestoneId: "m1",
        userId: "u1",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Project not found");
  });

  it("scopes the ticket, publishes, returns the reloaded projection", async () => {
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      existing: [],
      milestone: [{ id: "m1" }],
      returningRows: [{ id: "pt1" }],
    });
    findProjectTicket.mockResolvedValue(ticket);
    expect(
      await addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: 2,
        projectMilestoneId: "m1",
        userId: "u1",
      }),
    ).toEqual(ticket);
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
    expect(findProjectTicket).toHaveBeenCalledWith("o1", "p1", "t1", "u1");
  });

  it("500s when the insert returns nothing / the reload misses", async () => {
    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
    });
    const insert = await failureOf(() =>
      addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: undefined,
        projectMilestoneId: null,
        userId: "u1",
      }),
    );
    expect(insert?.status ?? insert?.constructor?.status).toBe(500);
    expect(insert?.message).toBe("Failed to scope ticket");

    txState({
      project: [{ id: "p1", organizationId: "o1" }],
      task: [{ boardId: "b1", boardOrganizationId: "o1" }],
      returningRows: [{ id: "pt1" }],
    });
    const reload = await failureOf(() =>
      addProjectTicket({
        projectId: "p1",
        taskId: "t1",
        rank: undefined,
        projectMilestoneId: null,
        userId: "u1",
      }),
    );
    expect(reload?.status ?? reload?.constructor?.status).toBe(500);
    expect(reload?.message).toBe("Failed to load scoped ticket");
  });
});
