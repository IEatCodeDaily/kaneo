import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: () => state.get(),
  };
});

import { queryRows } from "./row-query";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: { status?: number; message?: string }) => error,
  );

const field = { id: "f1", name: "Name", type: "text", options: null };

const storedRow = {
  id: "r1",
  position: 0,
  created_at: new Date("2026-01-01T00:00:00Z"),
  updated_at: null,
  created_by: "u1",
  updated_by: null,
  deleted_at: null,
  c_f1: "hello",
};

const lookups = { members: { u1: "Alice" }, tickets: {} };

describe("data-table row-query parity", () => {
  beforeEach(() => {
    // queryRows reads result.rows[0] = { rows, summary, table_total, groups }
    // from the driver face of the assembled WITH ... SELECT execute.
    state.set(
      fakeDb({
        rows: [
          {
            rows: [{ ...storedRow }],
            summary: { total: 1 },
            table_total: 1,
            groups: [],
          },
        ],
      }),
    );
  });

  it("queries live rows through the row-query SQL assembly", async () => {
    const page = await queryRows(
      state.get() as never,
      "t1",
      [field],
      {
        search: "",
        includeSystem: false,
        filters: [],
        sort: null,
        groupFieldId: null,
        hiddenFields: [],
        limit: 50,
        offset: 0,
        summaries: {},
      },
      lookups,
    );
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0].values.f1).toBe("hello");
  });
});
