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

import updateLabel from "./update-label";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("updateLabel parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("404s when the label does not exist", async () => {
    state.set(fakeDb({ query: { labelTable: { first: undefined } } }));
    const error = await failureOf(() => updateLabel("missing", "n", "#000"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Label not found");
  });

  it("updates and returns the label (task-level, no cascade)", async () => {
    const updated = { id: "label-1", name: "new", color: "#0f0" };
    state.set(
      fakeDb({
        query: { labelTable: { first: { id: "label-1", taskId: "t1" } } },
        returningRows: [updated],
      }),
    );
    expect(await updateLabel("label-1", "new", "#0f0")).toEqual(updated);
  });

  it("updates through a transaction and returns the updated row (org-level cascade runs)", async () => {
    const updated = { id: "label-1", name: "new", color: "#0f0" };
    state.set(
      fakeDb({
        query: {
          labelTable: {
            first: { id: "label-1", taskId: null, organizationId: "o1" },
          },
        },
        returningRows: [updated],
      }),
    );
    expect(await updateLabel("label-1", "new", "#0f0")).toEqual(updated);
  });
});
