import { beforeEach, describe, expect, it, vi } from "vitest";
import { runRoute } from "../effect/route";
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

const mocks = vi.hoisted(() => ({
  mutateTable: vi.fn(),
  insertTableRow: vi.fn(),
  authorize: vi.fn(),
  targetFields: vi.fn(),
}));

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

vi.mock("./controllers", () => ({
  mutateTable: mocks.mutateTable,
  insertTableRow: mocks.insertTableRow,
}));

vi.mock("./relations", () => ({
  authorize: mocks.authorize,
  targetFields: mocks.targetFields,
}));

import { importCsvEffect, parseCsv } from "./csv";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const textField = {
  id: "field-1",
  name: "Name",
  type: "text",
  options: null,
};

const members = [
  { id: "u1", name: "Alice", email: "alice@x.dev" },
  { id: "u2", name: "Bob", email: "bob@x.dev" },
];

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
  mocks.authorize.mockResolvedValue(undefined);
  mocks.targetFields.mockResolvedValue([textField]);
  mocks.insertTableRow.mockResolvedValue(undefined);
  mocks.mutateTable.mockImplementation(
    async (
      _organizationId: string,
      _tableId: string,
      _userId: string,
      run: (tx: unknown) => unknown,
    ) => run(state.get()),
  );
});

describe("parseCsv parity", () => {
  it("parses rows with quoted cells and embedded newlines", () => {
    const rows = parseCsv('name,note\r\n"Doe, Jane","line1\nline2"\r\n');
    expect(rows).toEqual([
      { line: 1, cells: ["name", "note"] },
      { line: 2, cells: ["Doe, Jane", "line1\nline2"] },
    ]);
  });

  it("strips a BOM and keeps the trailing row", () => {
    const rows = parseCsv("﻿a,b\n1,2");
    expect(rows).toEqual([
      { line: 1, cells: ["a", "b"] },
      { line: 2, cells: ["1", "2"] },
    ]);
  });

  it("rejects malformed quoting with the source line", async () => {
    const error = await failureOf(async () => parseCsv('a"b'));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Line 1: malformed CSV quoting");
    const unclosed = await failureOf(async () => parseCsv('"open'));
    expect(unclosed?.message).toBe("Line 1: unclosed CSV quote");
  });
});

describe("importCsv parity", () => {
  const base = {
    csv: "name\nAlice\nBob\n",
    mapping: ["field-1"],
    offset: 0,
    preview: true,
  };

  it("400s when columns are not all mapped", async () => {
    const error = await failureOf(() =>
      runRoute(
        importCsvEffect(
          "org-1",
          "table-1",
          { ...base, mapping: ["field-1", null] },
          "u1",
        ),
      ),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "Map every CSV column, or explicitly exclude it",
    );
  });

  it("400s when nothing is mapped", async () => {
    const error = await failureOf(() =>
      runRoute(
        importCsvEffect("org-1", "table-1", { ...base, mapping: [null] }, "u1"),
      ),
    );
    expect(error?.message).toBe("Map at least one field");
  });

  it("400s on duplicate mappings", async () => {
    const error = await failureOf(() =>
      runRoute(
        importCsvEffect(
          "org-1",
          "table-1",
          { ...base, mapping: ["field-1", "field-1"], csv: "a,a\n1,2" },
          "u1",
        ),
      ),
    );
    expect(error?.message).toBe("Map each field only once");
  });

  it("400s when a mapped field is not available", async () => {
    mocks.targetFields.mockResolvedValue([]);
    const error = await failureOf(() =>
      runRoute(importCsvEffect("org-1", "table-1", base, "u1")),
    );
    expect(error?.message).toBe(
      "A mapped field is unavailable. Refresh the mapping",
    );
  });

  it("previews a clean batch without creating rows", async () => {
    state.set(fakeDb({ selectQueue: [[members]] }));
    const result = await runRoute(
      importCsvEffect("org-1", "table-1", base, "u1"),
    );
    expect(result).toEqual({
      created: 0,
      checked: 2,
      total: 2,
      errors: [],
    });
  });

  it("reports rejected cells and marks the rest of the batch", async () => {
    mocks.targetFields.mockResolvedValue([
      {
        id: "field-1",
        name: "Name",
        type: "select",
        options: { choices: [{ id: "c1", label: "One" }] },
      },
    ]);
    state.set(fakeDb({ selectQueue: [[members]] }));
    const result = await runRoute(
      importCsvEffect(
        "org-1",
        "table-1",
        { ...base, csv: "name\nWrong\nOne\n" },
        "u1",
      ),
    );
    expect(result.created).toBe(0);
    expect(result.errors).toEqual([
      {
        line: 2,
        field: "Name",
        message: "Choice is missing or ambiguous",
      },
      {
        line: 3,
        field: "Batch",
        message: "Not imported because another row in this batch failed",
      },
    ]);
  });

  it("creates rows on an applied clean batch", async () => {
    state.set(fakeDb({ selectQueue: [[members]] }));
    const result = await runRoute(
      importCsvEffect("org-1", "table-1", { ...base, preview: false }, "u1"),
    );
    expect(result).toEqual({
      created: 2,
      checked: 2,
      total: 2,
      errors: [],
    });
  });
});
