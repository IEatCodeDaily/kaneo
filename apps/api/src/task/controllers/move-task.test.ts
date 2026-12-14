import { beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock(
  "../../project/publish-project-ticket-updates",
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      getProjectTicketMemberships: vi.fn(async () => [
        { projectId: "p1", organizationId: "o1" },
      ]),
    };
  },
);

import { publishEvent } from "../../events";
import moveTask from "./move-task";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const destinationBoard = { id: "b2", name: "Dest", organizationId: "o2" };

/** One fat row answers every plain select (columns, max position). */
const fatRow = {
  id: "c-done",
  slug: "done",
  position: 1,
  maxPosition: 3,
};

const moveDb = ({
  task = { id: "t1", boardId: "b1", status: "planned" } as unknown,
  columns = [fatRow] as unknown[],
  claimRows = [{ lastTaskNumber: 9 }] as unknown[],
  updatedRows = [{ id: "t1", boardId: "b2", status: "done" }] as unknown[],
} = {}) => {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = () => chain;
  chain.from = self;
  chain.innerJoin = self;
  chain.leftJoin = self;
  chain.where = self;
  chain.orderBy = self;
  chain.delete = self;
  // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
  chain.then = (
    onFulfilled: (value: unknown[]) => unknown,
    onRejected: (reason: unknown) => unknown,
  ) => Promise.resolve(columns).then(onFulfilled, onRejected);
  chain.query = new Proxy(
    {},
    {
      get: (_t, table) => ({
        findFirst: () =>
          Promise.resolve(
            table === "taskTable"
              ? (task ?? undefined)
              : table === "boardTable"
                ? destinationBoard
                : undefined,
          ),
      }),
    },
  );
  // Distinguish inside one tx: the first update's returning claims the
  // counter, the second returns the moved task, bare awaits (asset updates)
  // resolve [].
  let updateCount = 0;
  const updateChain: Record<string, unknown> = {
    set: () => updateChain,
    where: () => updateChain,
    // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
    then: (
      onFulfilled: (value: unknown[]) => unknown,
      onRejected: (reason: unknown) => unknown,
    ) => Promise.resolve([]).then(onFulfilled, onRejected),
    returning: () => {
      updateCount += 1;
      return Promise.resolve(updateCount === 1 ? claimRows : updatedRows);
    },
  };
  chain.update = () => updateChain;
  const insertChain: Record<string, unknown> = {
    onConflictDoNothing: () => insertChain,
    values: () => insertChain,
  };
  chain.insert = () => ({ values: () => insertChain });
  chain.transaction = (run: (tx: unknown) => unknown) => run(chain);
  return chain;
};

const call = (over: Record<string, unknown> = {}) =>
  moveTask({
    taskId: "t1",
    destinationBoardId: "b2",
    currentUserId: "u1",
    ...over,
  });

describe("moveTask parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(moveDb());
  });

  it("404s an unknown task", async () => {
    state.set(moveDb({ task: null }));
    const error = await failureOf(() => call());
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Task not found");
  });

  it("400s a move onto the same project", async () => {
    state.set(
      moveDb({ task: { id: "t1", boardId: "b2", status: "planned" } }),
    );
    const error = await failureOf(() => call({ destinationBoardId: "b2" }));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Task is already in that project");
  });

  it("400s a destination without a workflow", async () => {
    state.set(moveDb({ columns: [] }));
    const error = await failureOf(() => call());
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Destination project does not have a workflow");
  });

  it("400s a requested status the destination lacks", async () => {
    const error = await failureOf(() => call({ destinationStatus: "nope" }));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Selected status is not valid for the destination project",
    );
  });

  it("500s when the transactional update affects no rows", async () => {
    state.set(moveDb({ updatedRows: [] }));
    const error = await failureOf(() => call());
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to move task");
  });

  it("moves the task and publishes moved + project refreshes", async () => {
    const result = await call({ destinationStatus: "done" });
    expect(result).toMatchObject({
      sourceProjectId: "b2",
      destinationBoardId: "b2",
    });
    expect(publishEvent).toHaveBeenCalledWith(
      "task.moved",
      expect.objectContaining({ taskId: "t1", newStatus: "done" }),
    );
    expect(publishEvent).toHaveBeenCalledWith("project.updated", {
      organizationId: "o1",
      projectId: "p1",
    });
  });
});
