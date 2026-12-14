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

import { listTaskLinks } from "./list-task-links";

describe("listTaskLinks parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("parses metadata strings and passes null through", async () => {
    state.set(
      fakeDb({
        query: {
          externalLinkTable: {
            many: [
              { id: "l1", metadata: '{"a":1}' },
              { id: "l2", metadata: null },
            ],
          },
        },
      }),
    );
    expect(await listTaskLinks("t1")).toEqual([
      { id: "l1", metadata: { a: 1 } },
      { id: "l2", metadata: null },
    ]);
  });

  it("returns an empty list when the task has no links", async () => {
    state.set(fakeDb({}));
    expect(await listTaskLinks("t1")).toEqual([]);
  });
});
