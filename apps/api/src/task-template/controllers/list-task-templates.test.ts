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

import { listTaskTemplates } from "./list-task-templates";

describe("listTaskTemplates parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the organization's templates", async () => {
    const templates = [{ id: "tt1", name: "Bug report" }];
    state.set(fakeDb({ select: templates }));
    expect(await listTaskTemplates("o1")).toEqual(templates);
  });

  it("returns an empty list when none exist", async () => {
    state.set(fakeDb({ select: [] }));
    expect(await listTaskTemplates("o1")).toEqual([]);
  });
});
