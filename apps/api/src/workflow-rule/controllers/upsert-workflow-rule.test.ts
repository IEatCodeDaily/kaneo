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

import upsertWorkflowRule from "./upsert-workflow-rule";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const input = {
  boardId: "b1",
  integrationType: "github",
  eventType: "issue.opened",
  columnId: "c1",
};

describe("upsertWorkflowRule parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("400s when the column does not belong to the board", async () => {
    state.set(fakeDb({ query: { columnTable: { first: undefined } } }));
    const error = await failureOf(() => upsertWorkflowRule(input));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Column does not belong to the provided board",
    );
  });

  it("updates the existing rule for the board", async () => {
    const existing = { id: "wr1", boardId: "b1" };
    const updated = { id: "wr1", boardId: "b1", columnId: "c1" };
    state.set(
      fakeDb({
        query: {
          columnTable: { first: { id: "c1", boardId: "b1" } },
          workflowRuleTable: { first: existing },
        },
        returningRows: [updated],
      }),
    );
    expect(await upsertWorkflowRule(input)).toEqual(updated);
  });

  it("500s when the update affects no rows", async () => {
    state.set(
      fakeDb({
        query: {
          columnTable: { first: { id: "c1", boardId: "b1" } },
          workflowRuleTable: { first: { id: "wr1", boardId: "b1" } },
        },
        returningRows: [],
      }),
    );
    const error = await failureOf(() => upsertWorkflowRule(input));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to update workflow rule");
  });

  it("creates the rule when none exists", async () => {
    const created = { id: "wr2", boardId: "b1", columnId: "c1" };
    state.set(
      fakeDb({
        query: {
          columnTable: { first: { id: "c1", boardId: "b1" } },
          workflowRuleTable: { first: undefined },
        },
        returningRows: [created],
      }),
    );
    expect(await upsertWorkflowRule(input)).toEqual(created);
  });

  it("500s when the insert returns no rows", async () => {
    state.set(
      fakeDb({
        query: {
          columnTable: { first: { id: "c1", boardId: "b1" } },
          workflowRuleTable: { first: undefined },
        },
        returningRows: [],
      }),
    );
    const error = await failureOf(() => upsertWorkflowRule(input));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to create workflow rule");
  });
});
