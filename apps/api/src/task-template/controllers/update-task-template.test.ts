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

import { updateTaskTemplate } from "./update-task-template";

describe("updateTaskTemplate parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the updated template", async () => {
    const updated = { id: "tt1", organizationId: "o1", name: "Renamed" };
    state.set(fakeDb({ returningRows: [updated] }));
    expect(
      await updateTaskTemplate("o1", "tt1", {
        name: "Renamed",
        data: { title: "T" },
      }),
    ).toEqual(updated);
  });
});
