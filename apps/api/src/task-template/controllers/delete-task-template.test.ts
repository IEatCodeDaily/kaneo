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

import { deleteTaskTemplate } from "./delete-task-template";

describe("deleteTaskTemplate parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the deleted template", async () => {
    const deleted = { id: "tt1", organizationId: "o1", name: "Bug" };
    state.set(fakeDb({ returningRows: [deleted] }));
    expect(await deleteTaskTemplate("o1", "tt1")).toEqual(deleted);
  });
});
