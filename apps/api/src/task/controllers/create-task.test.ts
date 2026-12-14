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

vi.mock("../../notification/controllers/create-notification", () => ({
  default: vi.fn(async () => undefined),
}));

import { publishEvent } from "../../events";
import createNotification from "../../notification/controllers/create-notification";
import createTask from "./create-task";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

/**
 * One fat row answers every `db.select` (status validation, assignee name,
 * max position, board organization) because they all read the same static
 * select; the transaction's claim (update) and task insert get dedicated
 * returning rows, which fakeDb cannot split.
 */
const fatRow = {
  slug: "planned",
  statusType: "unstarted",
  position: 1,
  isFinal: false,
  name: "Ada",
  maxPosition: 4,
  organizationId: "o1",
};

const createDb = (claimRows: unknown[], createdRows: unknown[]) => {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.select = () => chain;
  chain.from = self;
  chain.innerJoin = self;
  chain.where = self;
  chain.limit = () => Promise.resolve([fatRow]);
  chain.orderBy = self;
  chain.query = new Proxy(
    {},
    {
      get: (_t, table) => ({
        findFirst: () =>
          Promise.resolve(
            table === "columnTable"
              ? { id: "c-planned", slug: "planned" }
              : undefined,
          ),
      }),
    },
  );
  chain.update = () => chain;
  chain.set = self;
  // The claim (update ... returning) resolves the claimed counter rows.
  chain.returning = () => Promise.resolve(claimRows);
  const insertChain: Record<string, unknown> = {
    returning: () => Promise.resolve(createdRows),
    onConflictDoNothing: () => insertChain,
    // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
    then: (
      onFulfilled: (value: unknown) => unknown,
      onRejected: (reason: unknown) => unknown,
    ) => Promise.resolve({}).then(onFulfilled, onRejected),
  };
  chain.insert = () => ({ values: () => insertChain });
  // Awaited select chains (status validation) resolve the fat row list.
  // biome-ignore lint/suspicious/noThenProperty: drizzle builders are thenable; the fake must be too
  chain.then = (
    onFulfilled: (value: unknown[]) => unknown,
    onRejected: (reason: unknown) => unknown,
  ) => Promise.resolve([fatRow]).then(onFulfilled, onRejected);
  chain.transaction = (run: (tx: unknown) => unknown) => run(chain);
  return chain;
};

const created = {
  id: "t9",
  boardId: "b1",
  title: "New ticket",
  status: "planned",
  description: 'ping <kaneo-mention id="u5"></kaneo-mention>',
  userId: "u2",
  number: 7,
};

const call = (over: Record<string, unknown> = {}) =>
  createTask({
    boardId: "b1",
    currentUserId: "u1",
    title: "New ticket",
    status: "planned",
    priority: "low",
    userId: "u2",
    ...over,
  });

describe("createTask parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(createDb([{ lastTaskNumber: 7 }], [created]));
  });

  it("rejects a status the board does not have", async () => {
    const error = await failureOf(() => call({ status: "nope" }));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toContain('Invalid status "nope"');
  });

  it("500s when the transactional insert returns nothing", async () => {
    state.set(createDb([{ lastTaskNumber: 7 }], []));
    const error = await failureOf(() => call());
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create task");
  });

  it("creates with the claimed number and follows creator + assignee", async () => {
    const result = await call();
    expect(result).toMatchObject({ id: "t9", assigneeName: "Ada" });
    expect(publishEvent).toHaveBeenCalledWith(
      "task.created",
      expect.objectContaining({ taskId: "t9", type: "created" }),
    );
  });

  it("notifies mentioned users through the shared mention path", async () => {
    await call();
    expect(createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u5",
        type: "task_mention",
        resourceType: "task",
      }),
    );
  });
});
