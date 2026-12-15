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

import { createTaskTemplate } from "./create-task-template";

describe("createTaskTemplate parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the created template", async () => {
    const created = { id: "tt1", organizationId: "o1", name: "Bug" };
    state.set(fakeDb({ returningRows: [created] }));
    expect(
      await createTaskTemplate("o1", { name: "Bug", data: { title: "T" } }),
    ).toEqual(created);
  });
});
