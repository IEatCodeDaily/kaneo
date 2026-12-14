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

import deleteWorkflowRule from "./delete-workflow-rule";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("deleteWorkflowRule parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("404s when the workflow rule does not exist", async () => {
    state.set(fakeDb({ query: { workflowRuleTable: { first: undefined } } }));
    const error = await failureOf(() => deleteWorkflowRule("missing"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Workflow rule not found");
  });

  it("deletes and returns the existing rule", async () => {
    const existing = { id: "wr1", boardId: "b1", columnId: "c1" };
    state.set(fakeDb({ query: { workflowRuleTable: { first: existing } } }));
    expect(await deleteWorkflowRule("wr1")).toEqual(existing);
  });
});
