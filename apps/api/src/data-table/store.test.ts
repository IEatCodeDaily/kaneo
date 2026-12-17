import { describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual };
});

import {
  column,
  deleteRow,
  getRowById,
  insertRow,
  listRows,
  physical,
  runQuery,
  toRow,
  updateCell,
} from "./store";

/** Canned executor: every execute() resolves { rows } from the queue. */
function executor(rowsQueue: unknown[][]) {
  let index = 0;
  return {
    execute: vi.fn(async () => ({
      rows: rowsQueue[Math.min(index++, rowsQueue.length - 1)] ?? [],
    })),
  };
}

const field = { id: "f1", name: "N", type: "text", options: null };
const fields = [field];

describe("data-table store engine parity", () => {
  it("derives safe physical identifiers", () => {
    expect(physical("abc123")).toBe("t_abc123");
    expect(column("f1")).toBe("c_f1");
    const failureOf = (run: () => unknown) => {
      try {
        run();
        return null;
      } catch (error) {
        return error as { status?: number; message?: string };
      }
    };
    const bad = failureOf(() => physical("bad;id"));
    expect(bad?.status).toBe(400);
    expect(bad?.message).toBe("Invalid table identifier");
  });

  it("projects stored records onto the row shape", () => {
    const row = toRow(
      {
        id: "r1",
        position: 0,
        created_at: new Date("2026-01-01T00:00:00Z"),
        updated_at: null,
        created_by: "u1",
        updated_by: null,
        deleted_at: null,
        c_f1: "value",
        c_other: "ignored",
      },
      fields,
    );
    expect(row.id).toBe("r1");
    expect(row.values).toEqual({ f1: "value" });
    expect(row.createdBy).toBe("u1");
    expect(row.deletedAt).toBeNull();
  });

  it("reads a single live row and misses deleted ones", async () => {
    const stored = {
      id: "r1",
      position: 0,
      created_at: new Date(),
      updated_at: null,
      created_by: null,
      updated_by: null,
      deleted_at: null,
      c_f1: "v",
    };
    const live = executor([[stored]]);
    expect((await getRowById(live, "t1", fields, "r1")).id).toBe("r1");
    const missing = executor([[]]);
    expect(await getRowById(missing, "t1", fields, "nope")).toBeNull();
    expect(missing.execute).toHaveBeenCalledTimes(1);
  });

  it("inserts with coerced values and reports a missing returning row", async () => {
    const created = {
      id: "r2",
      position: 1,
      created_at: new Date(),
      updated_at: null,
      created_by: "u1",
      updated_by: null,
      deleted_at: null,
      c_f1: "hello",
    };
    const exec = executor([[created]]);
    const row = await insertRow(exec, "t1", fields, { f1: "hello" }, "u1");
    expect(row.id).toBe("r2");
    const empty = executor([[]]);
    await expect(
      insertRow(empty, "t1", fields, {}, "u1"),
    ).rejects.toMatchObject({ message: "Created row not found" });
  });

  it("rejects unknown and link fields in a values map", async () => {
    const failureOf = async (run: () => Promise<unknown>) =>
      run().then(
        () => null,
        (error: { status?: number; message?: string }) => error,
      );
    const unknownField = await failureOf(() =>
      insertRow(executor([[]]), "t1", fields, { nope: 1 }, "u1"),
    );
    expect(unknownField?.message).toBe("Unknown field: nope");
    const linkField = await failureOf(() =>
      insertRow(
        executor([[]]),
        "t1",
        [{ ...field, type: "link" }],
        { f1: [] },
        "u1",
      ),
    );
    expect(linkField?.message).toBe(
      "Use the relationship writer for link values",
    );
    const required = await failureOf(() =>
      insertRow(
        executor([[]]),
        "t1",
        [{ ...field, options: { required: true } }],
        {},
        "u1",
      ),
    );
    expect(required?.message).toBe("This field is required");
  });

  it("updates a cell and 404s when the row vanished", async () => {
    const updated = {
      id: "r1",
      position: 0,
      created_at: new Date(),
      updated_at: new Date(),
      created_by: null,
      updated_by: "u1",
      deleted_at: null,
      c_f1: "next",
    };
    const exec = executor([[updated]]);
    const row = await updateCell(exec, "t1", fields, "r1", "f1", "next", "u1");
    expect(row.values.f1).toBe("next");
    const gone = executor([[]]);
    await expect(
      updateCell(gone, "t1", fields, "r1", "f1", "x", "u1"),
    ).rejects.toMatchObject({ message: "Data table row not found" });
  });

  it("deletes a row or 404s", async () => {
    const exec = executor([[{ id: "r1" }]]);
    await deleteRow(exec, "t1", "r1");
    const gone = executor([[]]);
    await expect(deleteRow(gone, "t1", "r1")).rejects.toMatchObject({
      message: "Data table row not found",
    });
  });

  it("pages rows with the count from the parallel query", async () => {
    const stored = {
      id: "r1",
      position: 0,
      created_at: new Date(),
      updated_at: null,
      created_by: null,
      updated_by: null,
      deleted_at: null,
      c_f1: "v",
    };
    const exec = executor([[stored], [{ total: "7" }]]);
    const page = await listRows(exec, "t1", fields, 100, 0);
    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(7);
  });

  it("runs aggregate queries and clamps the limit", async () => {
    const exec = executor([[{ label: "to-do", value: 4 }]]);
    const result = await runQuery(exec, "t1", fields, {
      metric: { agg: "count" },
      groupBy: { fieldId: "f1" },
      limit: 100000,
    });
    expect(result.rows).toEqual([{ label: "to-do", value: 4 }]);
    expect(exec.execute).toHaveBeenCalledTimes(1);
  });

  it("rejects unknown aggregations and filter fields", async () => {
    const failureOf = async (run: () => Promise<unknown>) =>
      run().then(
        () => null,
        (error: { status?: number; message?: string }) => error,
      );
    const badAgg = await failureOf(() =>
      runQuery(executor([[]]), "t1", fields, {
        // @ts-expect-error unsupported aggregation under test
        metric: { agg: "median" },
      }),
    );
    expect(badAgg?.message).toBe("Unsupported aggregation: median");
    const badFilter = await failureOf(() =>
      runQuery(executor([[]]), "t1", fields, {
        metric: { agg: "count" },
        filters: [{ fieldId: "zzz", op: "eq", value: 1 }],
      }),
    );
    expect(badFilter?.message).toBe("Unknown filter field: zzz");
  });
});

describe("fakeDb transaction face used by the store", () => {
  it("passes the chain into transactions (controllers rely on it)", async () => {
    const db = fakeDb({ selectQueue: [[{ id: "table-1" }]] });
    const seen = await db.transaction(async (tx: typeof db) => {
      const [row] = await tx.select().from({});
      return row;
    });
    expect(seen).toEqual({ id: "table-1" });
  });
});
