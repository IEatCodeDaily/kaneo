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

import getLabel from "./get-label";

const labelRow = {
  id: "label-1",
  name: "bug",
  color: "#f00",
  taskId: null,
  organizationId: "o1",
};

describe("getLabel parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("resolves the label row when found", async () => {
    state.set(fakeDb({ query: { labelTable: { first: labelRow } } }));
    // The awaited controller unwraps the relational findFirst result.
    expect(await getLabel("label-1")).toEqual(labelRow);
  });

  it("resolves undefined for a missing label (pre-migration behavior: the 404 guard checks the un-awaited promise and never fires)", async () => {
    state.set(fakeDb({ query: { labelTable: { first: undefined } } }));
    expect(await getLabel("missing")).toBeUndefined();
  });
});
