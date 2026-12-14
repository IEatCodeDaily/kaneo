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

import getLabelsByOrganizationId from "./get-labels-by-organization-id";
import getLabelsByTaskId from "./get-labels-by-task-id";

describe("label list reads parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  it("getLabelsByOrganizationId returns the org's labels", async () => {
    const rows = [{ id: "label-1", organizationId: "o1" }];
    state.set(fakeDb({ select: rows }));
    expect(await getLabelsByOrganizationId("o1")).toEqual(rows);
  });

  it("getLabelsByTaskId returns the task's labels", async () => {
    const rows = [{ id: "label-2", taskId: "t1" }];
    state.set(fakeDb({ query: { labelTable: { many: rows } } }));
    expect(await getLabelsByTaskId("t1")).toEqual(rows);
  });
});
