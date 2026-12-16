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

// Privilege resolver canned at the module seam (the same treatment
// csv.test.ts gives ./relations): this suite pins the controllers' own query
// pipelines against fakeDb rows, not resource-access's grant logic — every
// caller here gets "manage", so view/edit gates pass and the inaccessible
// branches stay pinned by the organization/board suites that own that module.
const access = vi.hoisted(() => {
  const rank = new Map<string, number>(
    (["none", "view", "edit", "manage"] as const).map(
      (value, index) => [value, index] as const,
    ),
  );
  const privilegeAllows = (
    actual: string,
    required: "view" | "edit" | "manage",
  ) => (rank.get(actual) ?? 0) >= (rank.get(required) ?? 0);
  return {
    RESOURCE_PRIVILEGES: ["none", "view", "edit", "manage"],
    RESOURCE_TYPES: ["board", "repo", "table", "project", "initiative"],
    highestPrivilege: (privileges: string[]) =>
      privileges.reduce(
        (highest, current) =>
          (rank.get(current) ?? 0) > (rank.get(highest) ?? 0)
            ? current
            : highest,
        "none",
      ),
    resolveDefaultPrivilege: (input: {
      resourceOrgPrivilege?: string | null;
      defaultResourcePrivilege?: string | null;
    }) =>
      input.resourceOrgPrivilege ?? input.defaultResourcePrivilege ?? "manage",
    privilegeAllows,
    hasOrganizationWideResourceAccess: (
      userRole?: string,
      memberRole?: string,
    ) =>
      userRole === "owner" ||
      userRole === "admin" ||
      memberRole === "owner" ||
      memberRole === "admin",
    getResourcePrivilege: async () => "manage",
    getResourcePrivileges: async (input: { resourceIds: string[] }) =>
      new Map(input.resourceIds.map((id) => [id, "manage" as const])),
    requireResourcePrivilege: async () => true,
    listAccessibleResourceIds: async (input: { resourceIds: string[] }) => [
      ...input.resourceIds,
    ],
    filterResourceIdsForTeam: (input: { resourceIds: readonly string[] }) => [
      ...input.resourceIds,
    ],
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

vi.mock("../resource-access", () => access);

import {
  addFieldToTable,
  addTableComment,
  addTableRow,
  createDashboard,
  createDataTable,
  deleteDashboard,
  deleteTableField,
  deleteTableRow,
  exportTableHistory,
  getDashboard,
  getDataTable,
  getPublicForm,
  getRowTickets,
  insertTableRow,
  linkRowToTask,
  listDashboards,
  listDataTables,
  listRowsForTask,
  listTableActivity,
  listTicketOptions,
  publishForm,
  queryDataTable,
  queryTableRows,
  restoreDataTable,
  revertTableActivity,
  revokeForm,
  softDeleteDataTable,
  submitPublicForm,
  ticketsForRows,
  unlinkRowTask,
  updateDashboard,
  updateDataTable,
  updateTableCell,
  updateTableField,
} from "./controllers";
import { version as relationVersion } from "./relations";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: { status?: number; message?: string }) => error,
  );

const NOW = new Date("2026-01-01T00:00:00Z");

// Physical-safe ids: store/relations build SQL identifiers from these, and
// the trust boundary only admits [a-zA-Z0-9]+ — fixture ids stay cuid-shaped.
const tableRow = {
  id: "tbl1",
  organizationId: "org-1",
  name: "Tasks",
  slug: "tasks",
  icon: null,
  deletedAt: null,
  formSlug: null,
  formFields: null,
  orgPrivilege: null,
  createdAt: NOW,
  updatedAt: null,
};
const trashedTable = { ...tableRow, deletedAt: NOW };
const publishedTable = {
  ...tableRow,
  formSlug: "form-1",
  formFields: ["f1", "fs"],
};
const t2Row = { ...tableRow, id: "tbl2", name: "Notes", slug: "notes" };

const fieldRow = {
  id: "f1",
  tableId: "tbl1",
  name: "Name",
  type: "text",
  options: null,
  position: 0,
  deletedAt: null,
  createdAt: NOW,
  updatedAt: null,
};
const selectField = {
  ...fieldRow,
  id: "fs",
  type: "select",
  position: 1,
  options: {
    choices: [{ id: "s1", label: "S" }],
    defaultValue: "s1",
    required: true,
  },
};
const linkField = {
  ...fieldRow,
  id: "lf",
  name: "Linked",
  type: "link",
  position: 2,
  options: { relationId: "rel1", side: "source", targetTableId: "tbl2" },
};
const relationRow = {
  id: "rel1",
  organizationId: "org-1",
  sourceTableId: "tbl1",
  sourceFieldId: "lf",
  targetTableId: "tbl2",
  targetFieldId: "tf2",
  sourceMax: "many" as const,
  targetMax: "many" as const,
  deletedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
};
const t2Field = { ...fieldRow, id: "tf2", tableId: "tbl2" };
const ticketField = {
  ...fieldRow,
  id: "ft",
  name: "Tickets",
  type: "ticket",
  position: 3,
  options: { boardIds: ["board-1"] },
};

const taskJoinRow = {
  id: "task-1",
  number: 7,
  title: "Ship",
  status: "in_progress",
  boardId: "board-1",
  boardSlug: "kan",
};

const R1 = {
  id: "r1",
  position: 0,
  created_at: NOW,
  updated_at: null,
  created_by: "u1",
  updated_by: null,
  deleted_at: null,
  c_f1: "hello",
};

const baselineEntry = { id: "a0", type: "baseline" };
const activityEntry = {
  id: "a1",
  type: "cell_updated",
  rowId: "r1",
  fieldId: "f1",
  data: { from: "a", to: "b" },
  createdAt: NOW,
  userId: "u1",
  userName: "Alice",
  userImage: null,
};
const externalLinkRow = {
  id: "link-1",
  taskId: "task-1",
  integrationId: null,
  externalId: "r1",
  resourceType: "table_row",
  url: "https://app.test/x",
  title: "Tasks",
  metadata: JSON.stringify({ tableId: "tbl1" }),
};
const dashRow = {
  id: "dash-1",
  organizationId: "org-1",
  name: "Overview",
  slug: "overview",
  panels: [],
  createdAt: NOW,
  updatedAt: null,
};

// Mutate-table seating: the audit writer's lock/baseline prelude that every
// mutating controller runs before its own body. Typed unknown[][] so the
// per-test .concat() stays shape-free.
const mutateSeating = (): unknown[][] => [[], [tableRow], [], [baselineEntry]];

describe("data-table controllers parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    state.set(fakeDb({}));
  });

  // ── table CRUD ──────────────────────────────────────────────────────────

  describe("listDataTables", () => {
    it("lists live tables of the organization", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow, trashedTable]] }));
      const tables = await listDataTables("org-1");
      expect(tables).toEqual([tableRow, trashedTable]);
    });
  });
  describe("createDataTable", () => {
    it("creates the table, physical store and baseline", async () => {
      state.set(
        fakeDb({ selectQueue: [[], [], [], []], returningRows: [tableRow] }),
      );
      const created = await createDataTable("org-1", { name: "Tasks" }, "u1");
      expect(created).toEqual(tableRow);
    });
  });

  describe("getDataTable", () => {
    it("404s when the table is missing or foreign", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() => getDataTable("org-1", "table-x"));
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Data table not found");
    });

    it("serves fields, rows and no edit rights without a user", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], [fieldRow]], rows: [R1] }));
      const result = await getDataTable("org-1", "tbl1");
      expect(result.canEdit).toBe(false);
      expect(result.fields).toEqual([fieldRow]);
      expect(result.rows[0]?.values.f1).toBe("hello");
      expect(result.total).toBe(0);
      expect(result.tickets).toEqual({});
    });

    it("grants edit to a privileged user", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], [fieldRow]], rows: [R1] }));
      const result = await getDataTable("org-1", "tbl1", 0, "u1");
      expect(result.canEdit).toBe(true);
    });
  });

  describe("updateDataTable", () => {
    it("returns the table untouched when nothing changes", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating() }));
      const result = await updateDataTable("org-1", "tbl1", {}, "u1");
      expect(result).toEqual(tableRow);
    });

    it("renames the table and logs the change", async () => {
      const renamed = { ...tableRow, name: "Renamed" };
      state.set(
        fakeDb({
          selectQueue: mutateSeating(),
          returningRows: [renamed],
        }),
      );
      const result = await updateDataTable(
        "org-1",
        "tbl1",
        { name: "Renamed" },
        "u1",
      );
      expect(result).toEqual(renamed);
    });
  });

  describe("softDeleteDataTable / restoreDataTable", () => {
    it("trashes a live table", async () => {
      const trashed = { ...tableRow, deletedAt: new Date() };
      state.set(
        fakeDb({
          selectQueue: mutateSeating(),
          returningRows: [trashed],
        }),
      );
      expect(await softDeleteDataTable("org-1", "tbl1", "u1")).toEqual(trashed);
    });

    it("is idempotent for an already trashed table", async () => {
      state.set(
        fakeDb({ selectQueue: [[], [trashedTable], [], [baselineEntry]] }),
      );
      expect(await softDeleteDataTable("org-1", "tbl1", "u1")).toEqual(
        trashedTable,
      );
    });

    it("restores a trashed table", async () => {
      state.set(
        fakeDb({
          selectQueue: [[], [trashedTable], [], [baselineEntry]],
          returningRows: [tableRow],
        }),
      );
      expect(await restoreDataTable("org-1", "tbl1", "u1")).toEqual(tableRow);
    });
  });

  // ── activity & comments ─────────────────────────────────────────────────

  describe("listTableActivity", () => {
    it("pages activity newest-first with redacted history", async () => {
      state.set(
        fakeDb({ selectQueue: [[tableRow], [activityEntry]], rows: [] }),
      );
      const entries = await listTableActivity("org-1", "tbl1");
      expect(entries).toHaveLength(1);
      expect(entries[0]?.id).toBe("a1");
      expect(entries[0]?.data).toEqual({ from: "a", to: "b" });
    });

    it("rejects invalid pagination", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow]] }));
      const error = await failureOf(() =>
        listTableActivity("org-1", "tbl1", undefined, -1),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe("Invalid activity pagination");
    });
  });

  describe("addTableComment", () => {
    it("rejects empty and oversized content", async () => {
      const empty = await failureOf(() =>
        addTableComment("org-1", "tbl1", "   ", undefined, "u1"),
      );
      expect(empty?.status).toBe(400);
      expect(empty?.message).toBe("Comment must contain 1–20000 characters");
      const oversized = await failureOf(() =>
        addTableComment("org-1", "tbl1", "x".repeat(20001), undefined, "u1"),
      );
      expect(oversized?.status).toBe(400);
    });

    it("appends a comment entry with the author face", async () => {
      const comment = { ...activityEntry, type: "comment_added" };
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([
            [fieldRow],
            [{ name: "Alice", image: null }],
          ]),
          returningRows: [comment],
        }),
      );
      const result = await addTableComment(
        "org-1",
        "tbl1",
        "  hi  ",
        undefined,
        "u1",
      );
      expect(result.type).toBe("comment_added");
      expect(result.userName).toBe("Alice");
    });

    it("404s when the commented row is missing", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating(), rows: [] }));
      const error = await failureOf(() =>
        addTableComment("org-1", "tbl1", "hi", "r-x", "u1"),
      );
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Row not found");
    });

    it("400s while the table is trashed", async () => {
      state.set(
        fakeDb({ selectQueue: [[], [trashedTable], [], [baselineEntry]] }),
      );
      const error = await failureOf(() =>
        addTableComment("org-1", "tbl1", "hi", undefined, "u1"),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe("Restore the table before editing it");
    });

    it("409s when relationships changed under the lock", async () => {
      const drift = {
        ...relationRow,
        sourceTableId: "table-9",
        targetTableId: "table-10",
      };
      state.set(fakeDb({ selectQueue: [[], [tableRow], [drift]] }));
      const error = await failureOf(() =>
        updateDataTable("org-1", "tbl1", { name: "X" }, "u1"),
      );
      expect(error?.status).toBe(409);
      expect(error?.message).toBe("Table relationships changed. Please retry");
    });
  });

  // ── fields ──────────────────────────────────────────────────────────────

  describe("addFieldToTable", () => {
    it("appends a typed field with the next position", async () => {
      const created = { ...fieldRow, id: "f2", position: 1 };
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([[{ position: 0 }]]),
          returningRows: [created],
        }),
      );
      const result = await addFieldToTable(
        "org-1",
        "tbl1",
        { name: "Extra", type: "text" },
        "u1",
      );
      expect(result).toEqual(created);
    });

    it("rejects an unparseable lookup config at the options schema", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating() }));
      const error = await failureOf(() =>
        addFieldToTable(
          "org-1",
          "tbl1",
          { name: "L", type: "lookup", options: {} },
          "u1",
        ),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toContain("Invalid field options");
    });

    it("creates a lookup field with the target snapshot", async () => {
      const created = { ...fieldRow, id: "fl", type: "lookup", position: 2 };
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([
            [linkField],
            [relationRow],
            [t2Row],
            [t2Field],
            [{ position: 1 }],
          ]),
          returningRows: [created],
        }),
      );
      const result = await addFieldToTable(
        "org-1",
        "tbl1",
        {
          name: "Lookup",
          type: "lookup",
          options: { linkFieldId: "lf", targetFieldId: "tf2" },
        },
        "u1",
      );
      expect(result).toEqual(created);
    });
  });

  describe("updateTableField", () => {
    it("renames a field in place", async () => {
      const renamed = { ...fieldRow, name: "New" };
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([[fieldRow]]),
          returningRows: [renamed],
        }),
      );
      const result = await updateTableField(
        "org-1",
        "tbl1",
        "f1",
        { name: "New" },
        "u1",
      );
      expect(result).toEqual(renamed);
    });

    it("returns the field untouched on a no-op save", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[fieldRow]]) }));
      const result = await updateTableField("org-1", "tbl1", "f1", {}, "u1");
      expect(result).toEqual(fieldRow);
    });

    it("keeps lookup config verbatim through a no-op save", async () => {
      const stored = {
        ...fieldRow,
        id: "fl",
        type: "lookup",
        options: { linkFieldId: "lf", targetFieldId: "tf2" },
      };
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[stored]]) }));
      const result = await updateTableField(
        "org-1",
        "tbl1",
        "fl",
        { options: { linkFieldId: "lf", targetFieldId: "tf2" } },
        "u1",
      );
      expect(result).toEqual(stored);
    });

    it("refuses relationship retargeting", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[linkField]]) }));
      const error = await failureOf(() =>
        updateTableField("org-1", "tbl1", "lf", { type: "text" }, "u1"),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe(
        "Relationship targets and cardinality cannot be changed here; create a new relationship",
      );
    });

    it("refuses converting out of lookup", async () => {
      const stored = {
        ...fieldRow,
        id: "fl",
        type: "lookup",
        options: { linkFieldId: "lf", targetFieldId: "tf2" },
      };
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[stored]]) }));
      const error = await failureOf(() =>
        updateTableField("org-1", "tbl1", "fl", { type: "text" }, "u1"),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe(
        "Lookup fields cannot be converted; create a new field instead",
      );
    });

    it("refuses changed lookup config", async () => {
      const stored = {
        ...fieldRow,
        id: "fl",
        type: "lookup",
        options: { linkFieldId: "lf", targetFieldId: "tf2" },
      };
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[stored]]) }));
      const error = await failureOf(() =>
        updateTableField(
          "org-1",
          "tbl1",
          "fl",
          { options: { linkFieldId: "zz", targetFieldId: "tf2" } },
          "u1",
        ),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe(
        "Lookup configuration cannot be changed; create a new field",
      );
    });
  });

  describe("deleteTableField", () => {
    it("soft-deletes a plain field and prunes views", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([[fieldRow], []]),
          rows: [R1],
          returningRows: [{ id: "a1" }],
        }),
      );
      const result = await deleteTableField("org-1", "tbl1", "f1", "u1");
      expect(result).toEqual({ success: true });
    });
  });

  // ── rows ────────────────────────────────────────────────────────────────

  describe("addTableRow", () => {
    it("fills defaults, inserts and projects the row", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([[selectField]]),
          rows: [{ ...R1, c_fs: "s1" }],
          returningRows: [{ ...activityEntry, type: "row_created" }],
        }),
      );
      const row = await addTableRow("org-1", "tbl1", {}, "u1");
      expect(row.id).toBe("r1");
      expect(row.values.fs).toBe("s1");
    });

    it("404s when the insert returns nothing", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([[fieldRow]]),
          rows: [],
        }),
      );
      const error = await failureOf(() =>
        addTableRow("org-1", "tbl1", { f1: "x" }, "u1"),
      );
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Created row not found");
    });
  });

  describe("updateTableCell", () => {
    const seating = (fields: unknown[]) => mutateSeating().concat([fields]);

    it("updates a changed cell and logs the edit", async () => {
      state.set(
        fakeDb({
          selectQueue: seating([fieldRow]),
          rows: [R1],
          returningRows: [activityEntry],
        }),
      );
      const result = await updateTableCell(
        "org-1",
        "tbl1",
        "r1",
        "f1",
        "next",
        "u1",
      );
      expect(result.values.f1).toBe("hello");
      expect(result.tickets).toEqual({});
    });

    it("is a no-op when the stored value already matches", async () => {
      state.set(
        fakeDb({
          selectQueue: seating([fieldRow]),
          rows: [{ ...R1, same: true }],
        }),
      );
      const result = await updateTableCell(
        "org-1",
        "tbl1",
        "r1",
        "f1",
        "hello",
        "u1",
      );
      expect(result.id).toBe("r1");
    });

    it("404s when the row is missing", async () => {
      state.set(fakeDb({ selectQueue: seating([fieldRow]), rows: [] }));
      const error = await failureOf(() =>
        updateTableCell("org-1", "tbl1", "r-x", "f1", "x", "u1"),
      );
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Row not found");
    });

    it("writes link cells through the relationship writer", async () => {
      const r1 = { ...R1, c_lf: ["r1"] };
      state.set(
        fakeDb({
          selectQueue: seating([linkField]).concat([
            [relationRow], // writeLinks relationFor
            [tableRow], // authorize: table-1
            [t2Row], // authorize: table-2
            [relationRow], // project relationFor (retained)
            [t2Row], // project table
            [t2Field], // labels targetFields
          ]),
          rows: [r1],
        }),
      );
      const version = relationVersion(relationRow, ["r1"]);
      const result = await updateTableCell(
        "org-1",
        "tbl1",
        "r1",
        "lf",
        ["r1"],
        "u1",
        version,
      );
      expect(result.values.lf).toMatchObject({
        kind: "link",
        status: "ok",
        total: 1,
      });
    });
  });

  describe("deleteTableRow", () => {
    it("trashes a row, drops its external links and logs it", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([
            [fieldRow],
            [externalLinkRow],
            [taskJoinRow],
          ]),
          rows: [R1],
        }),
      );
      expect(await deleteTableRow("org-1", "tbl1", "r1", "u1")).toBeUndefined();
    });

    it("404s when the row is missing", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([[fieldRow]]),
          rows: [],
        }),
      );
      const error = await failureOf(() =>
        deleteTableRow("org-1", "tbl1", "r-x", "u1"),
      );
      expect(error?.status).toBe(404);
    });
  });

  describe("queryTableRows", () => {
    it("runs the row-query pipeline inside a repeatable-read tx", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [tableRow],
            [fieldRow],
            [{ id: "u1", name: "Alice", email: "a@x.dev" }],
          ],
          rows: [
            {
              rows: [R1],
              summary: { total: 1 },
              table_total: 1,
              groups: [],
            },
          ],
        }),
      );
      const page = await queryTableRows("org-1", "tbl1", {
        search: "",
        includeSystem: false,
        filters: [],
        sort: null,
        groupFieldId: null,
        limit: 50,
        offset: 0,
        summaries: {},
      });
      expect(page.rows?.[0]?.values.f1).toBe("hello");
      expect(page.tickets).toEqual({});
    });
  });

  describe("queryDataTable", () => {
    it("runs aggregate queries on live tables", async () => {
      state.set(
        fakeDb({
          selectQueue: [[tableRow], [fieldRow]],
          rows: [{ label: "hello", value: 4 }],
        }),
      );
      const result = await queryDataTable("org-1", "tbl1", {
        metric: { agg: "count" },
      });
      expect(result.rows).toEqual([{ label: "hello", value: 4 }]);
    });
  });

  // ── dashboards ──────────────────────────────────────────────────────────

  describe("dashboards", () => {
    it("lists dashboards in creation order", async () => {
      state.set(fakeDb({ selectQueue: [[dashRow]] }));
      expect(await listDashboards("org-1")).toEqual([dashRow]);
    });

    it("creates a dashboard with a unique slug", async () => {
      state.set(fakeDb({ selectQueue: [[]], returningRows: [dashRow] }));
      expect(await createDashboard("org-1", { name: "Overview" })).toEqual(
        dashRow,
      );
    });

    it("resolves a dashboard", async () => {
      state.set(fakeDb({ selectQueue: [[dashRow]] }));
      expect(await getDashboard("org-1", "dash-1")).toEqual(dashRow);
    });

    it("404s on an unknown dashboard", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() => getDashboard("org-1", "dash-x"));
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Dashboard not found");
    });

    it("validates panel tables before updating", async () => {
      state.set(fakeDb({ selectQueue: [[dashRow], []] }));
      const error = await failureOf(() =>
        updateDashboard("org-1", "dash-1", {
          panels: [
            {
              id: "p1",
              title: "Count",
              type: "stat",
              span: 6,
              query: { tableId: "table-x", metric: { agg: "count" } },
            },
          ],
        }),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe("Panel references unknown table: table-x");
    });

    it("updates name and validated panels", async () => {
      const updated = { ...dashRow, name: "Renamed" };
      state.set(
        fakeDb({
          selectQueue: [[dashRow], [tableRow]],
          returningRows: [updated],
        }),
      );
      const result = await updateDashboard("org-1", "dash-1", {
        name: "Renamed",
        panels: [
          {
            id: "p1",
            title: "Count",
            type: "stat",
            span: 6,
            query: { tableId: "tbl1", metric: { agg: "count" } },
          },
        ],
      });
      expect(result).toEqual(updated);
    });

    it("deletes a dashboard", async () => {
      state.set(fakeDb({ selectQueue: [[dashRow]] }));
      expect(await deleteDashboard("org-1", "dash-1")).toEqual({
        success: true,
      });
    });
  });

  // ── ticket cells & row ↔ task links ─────────────────────────────────────

  describe("ticketsForRows", () => {
    it("resolves ticket refs for a page of rows", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [taskJoinRow, { ...taskJoinRow, id: "task-2", number: 8 }],
          ],
        }),
      );
      const refs = await ticketsForRows(
        "org-1",
        [{ id: "ft", type: "ticket", options: null }],
        [
          { values: { ft: ["task-1", "task-1"] } },
          { values: { ft: ["task-2"] } },
        ],
        state.get() as never,
      );
      expect(Object.keys(refs).sort()).toEqual(["task-1", "task-2"]);
      expect(refs["task-1"]?.key).toBe("KAN-7");
    });

    it("skips the query without ticket fields", async () => {
      expect(
        await ticketsForRows(
          "org-1",
          [{ id: "f1", type: "text", options: null }],
          [{ values: {} }],
          state.get() as never,
        ),
      ).toEqual({});
    });
  });

  describe("listTicketOptions", () => {
    it("browses live tickets on the allowed, accessible boards", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [tableRow],
            [ticketField],
            [{ id: "board-1" }],
            [taskJoinRow],
          ],
        }),
      );
      const refs = await listTicketOptions("org-1", "tbl1", "ft", "u1", "");
      expect(refs).toEqual([
        {
          id: "task-1",
          key: "KAN-7",
          title: "Ship",
          status: "in_progress",
          boardId: "board-1",
          boardSlug: "kan",
        },
      ]);
    });

    it("browses a draft field's boards without metadata", async () => {
      state.set(
        fakeDb({
          selectQueue: [[tableRow], [{ id: "board-1" }], [taskJoinRow]],
        }),
      );
      const refs = await listTicketOptions("org-1", "tbl1", "draft", "u1", "", [
        "board-1",
      ]);
      expect(refs).toHaveLength(1);
    });

    it("matches a #number query", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [tableRow],
            [ticketField],
            [{ id: "board-1" }],
            [taskJoinRow],
          ],
        }),
      );
      expect(
        await listTicketOptions("org-1", "tbl1", "ft", "u1", "7"),
      ).toHaveLength(1);
    });

    it("400s on a non-ticket field", async () => {
      state.set(fakeDb({ selectQueue: [[tableRow], [fieldRow]] }));
      const error = await failureOf(() =>
        listTicketOptions("org-1", "tbl1", "f1", "u1", ""),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe("Not a ticket field");
    });
  });

  describe("getRowTickets", () => {
    it("lists the row's linked tickets", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [fieldRow],
            [
              {
                id: "link-1",
                taskId: "task-1",
                url: "https://app.test/x",
                title: "Row",
                taskTitle: "Ship",
                taskStatus: "in_progress",
                taskNumber: 7,
                boardSlug: "kan",
              },
            ],
          ],
          rows: [R1],
        }),
      );
      const tickets = await getRowTickets("org-1", "tbl1", "r1");
      expect(tickets).toEqual([
        {
          id: "link-1",
          taskId: "task-1",
          url: "https://app.test/x",
          title: "Row",
          taskTitle: "Ship",
          taskStatus: "in_progress",
          key: "KAN-7",
          boardSlug: "kan",
        },
      ]);
    });

    it("404s when the row is missing", async () => {
      state.set(fakeDb({ selectQueue: [[fieldRow]], rows: [] }));
      const error = await failureOf(() =>
        getRowTickets("org-1", "tbl1", "r-x"),
      );
      expect(error?.status).toBe(404);
    });
  });

  describe("linkRowToTask / unlinkRowTask", () => {
    const linkSeating = (
      existing: unknown[],
    ): { selectQueue: unknown[][]; rows: unknown[] } => ({
      selectQueue: mutateSeating().concat([
        [{ id: "task-1" }],
        [fieldRow],
        existing,
      ]),
      rows: [R1],
    });

    it("404s on a foreign task", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[]]) }));
      const error = await failureOf(() =>
        linkRowToTask("org-1", "tbl1", "r1", "task-x", "u1"),
      );
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Task not found");
    });

    it("404s on a missing row", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([[{ id: "task-1" }], [fieldRow]]),
          rows: [],
        }),
      );
      const error = await failureOf(() =>
        linkRowToTask("org-1", "tbl1", "r-x", "task-1", "u1"),
      );
      expect(error?.status).toBe(404);
    });

    it("is idempotent when the link exists", async () => {
      state.set(fakeDb(linkSeating([{ id: "link-1" }])));
      const result = await linkRowToTask("org-1", "tbl1", "r1", "task-1", "u1");
      expect(result).toEqual({ success: true, alreadyLinked: true });
    });

    it("creates the external link with the client URL", async () => {
      vi.stubEnv("KANEO_CLIENT_URL", "https://app.test");
      state.set(
        fakeDb({
          ...linkSeating([]),
          selectQueue: linkSeating([]).selectQueue.concat([
            [{ slug: "acme" }],
            [taskJoinRow],
          ]),
          returningRows: [externalLinkRow],
        }),
      );
      const result = await linkRowToTask("org-1", "tbl1", "r1", "task-1", "u1");
      expect(result).toEqual({ success: true, alreadyLinked: false });
    });

    it("400s when the client URL is not configured", async () => {
      vi.stubEnv("KANEO_CLIENT_URL", "");
      state.set(
        fakeDb({
          ...linkSeating([]),
          selectQueue: linkSeating([]).selectQueue.concat([[{ slug: "acme" }]]),
        }),
      );
      const error = await failureOf(() =>
        linkRowToTask("org-1", "tbl1", "r1", "task-1", "u1"),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe("KANEO_CLIENT_URL is not configured");
    });

    it("unlinks and logs the removal", async () => {
      state.set(
        fakeDb({
          ...linkSeating([]),
          selectQueue: linkSeating([]).selectQueue.concat([[taskJoinRow]]),
          returningRows: [externalLinkRow],
        }),
      );
      expect(
        await unlinkRowTask("org-1", "tbl1", "r1", "task-1", "u1"),
      ).toEqual({ success: true });
    });

    it("succeeds without links to remove", async () => {
      state.set(fakeDb({ ...linkSeating([]), returningRows: [] }));
      expect(
        await unlinkRowTask("org-1", "tbl1", "r1", "task-1", "u1"),
      ).toEqual({ success: true });
    });
  });

  describe("listRowsForTask", () => {
    it("collects linked rows and ticket cells, skipping broken metadata", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [{ id: "task-1" }],
            [
              externalLinkRow,
              {
                ...externalLinkRow,
                id: "link-2",
                externalId: "r2",
                metadata: "{oops",
              },
            ],
            [{ id: "tbl1" }, { id: "tbl2" }],
            [tableRow],
            [fieldRow],
            [],
            [{ slug: "acme" }],
          ],
          rows: [R1],
        }),
      );
      const result = await listRowsForTask("org-1", "task-1", "u1");
      expect(result.organizationSlug).toBe("acme");
      expect(result.tables).toHaveLength(1);
      expect(result.tables[0]?.tableId).toBe("tbl1");
      expect(result.tables[0]?.rows[0]?.linked).toBe(true);
      expect(result.tables[0]?.canEdit).toBe(true);
    });
  });

  // ── history export & revert ─────────────────────────────────────────────

  describe("exportTableHistory", () => {
    it("exports the snapshot with redacted events", async () => {
      state.set(
        fakeDb({
          selectQueue: [[tableRow], [fieldRow], [], [activityEntry]],
          rows: [R1],
        }),
      );
      const archive = await exportTableHistory("org-1", "tbl1");
      expect(archive.version).toBe(1);
      expect(archive.events).toHaveLength(1);
      expect(archive.historyStartsAt).toBeNull();
      expect(archive.rows[0]?.id).toBe("r1");
    });
  });

  describe("revertTableActivity", () => {
    const beforeField = { ...fieldRow, name: "Old", type: "text" };
    const afterField = { ...fieldRow, name: "Name", type: "number" };
    const revertEvent = {
      id: "a2",
      type: "field_updated",
      rowId: null,
      fieldId: "f1",
      userId: "u1",
      createdAt: NOW,
      data: {
        beforeField,
        afterField,
        beforeColumn: [{ id: "r1", value: "v", rawValue: '"v"' }],
        afterColumn: [{ id: "r1", value: "hello", rawValue: null }],
        tickets: {},
      },
    };

    it("404s on a missing activity", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[]]) }));
      const error = await failureOf(() =>
        revertTableActivity("org-1", "tbl1", "a-x", "u1"),
      );
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Table activity not found");
    });

    it("409s on a non-conversion event", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([
            [{ ...revertEvent, type: "comment_added", data: null }],
          ]),
        }),
      );
      const error = await failureOf(() =>
        revertTableActivity("org-1", "tbl1", "a2", "u1"),
      );
      expect(error?.status).toBe(409);
    });

    it("409s when a later edit touches the field", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([
            [revertEvent],
            [afterField],
            [{ id: "later" }],
          ]),
          rows: [R1],
        }),
      );
      const error = await failureOf(() =>
        revertTableActivity("org-1", "tbl1", "a2", "u1"),
      );
      expect(error?.status).toBe(409);
      expect(error?.message).toBe(
        "Field changed since this conversion; restore would overwrite later edits",
      );
    });

    it("restores the previous field type and column", async () => {
      const restored = { ...beforeField };
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([
            [revertEvent],
            [afterField],
            [],
          ]),
          rows: [R1],
          returningRows: [restored],
        }),
      );
      const result = await revertTableActivity("org-1", "tbl1", "a2", "u1");
      expect(result).toEqual({ success: true });
    });
  });

  // ── public form ─────────────────────────────────────────────────────────

  describe("getPublicForm", () => {
    it("serves fillable fields with their options", async () => {
      state.set(
        fakeDb({
          selectQueue: [
            [publishedTable],
            [{ tablesEnabled: true }],
            [fieldRow, selectField],
          ],
        }),
      );
      const form = await getPublicForm("form-1");
      expect(form.name).toBe("Tasks");
      expect(form.fields).toHaveLength(2);
      expect(form.fields[0]?.required).toBe(false);
      expect(form.fields[1]?.required).toBe(true);
      expect(form.fields[1]?.choices).toEqual([{ id: "s1", label: "S" }]);
    });

    it("404s on an unknown or revoked slug", async () => {
      state.set(fakeDb({ selectQueue: [[]] }));
      const error = await failureOf(() => getPublicForm("nope"));
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Form not found");
    });

    it("404s while the tables feature is disabled", async () => {
      state.set(
        fakeDb({
          selectQueue: [[publishedTable], [{ tablesEnabled: false }]],
        }),
      );
      const error = await failureOf(() => getPublicForm("form-1"));
      expect(error?.status).toBe(404);
      expect(error?.message).toBe("Tables feature is not enabled");
    });
  });

  describe("submitPublicForm", () => {
    const seating = () => [
      [publishedTable],
      [{ tablesEnabled: true }],
      [fieldRow, selectField],
    ];

    it("400s on off-form keys", async () => {
      state.set(fakeDb({ selectQueue: seating() }));
      const error = await failureOf(() =>
        submitPublicForm("form-1", { zzz: "x" }),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe("Unknown form field");
    });

    it("400s when a required field is missing", async () => {
      state.set(fakeDb({ selectQueue: seating() }));
      const error = await failureOf(() =>
        submitPublicForm("form-1", { f1: "x" }),
      );
      expect(error?.status).toBe(400);
      expect(error?.message).toBe("This field is required");
    });

    it("429s past the per-minute rate", async () => {
      state.set(fakeDb({ selectQueue: seating(), rows: [{ n: 30 }] }));
      const error = await failureOf(() =>
        submitPublicForm("form-1", { f1: "x", fs: "s1" }),
      );
      expect(error?.status).toBe(429);
      expect(error?.message).toBe("Too many submissions; try again shortly");
    });

    it("inserts an anonymous row", async () => {
      state.set(fakeDb({ selectQueue: seating(), rows: [{ ...R1, n: 0 }] }));
      expect(await submitPublicForm("form-1", { f1: "x", fs: "s1" })).toEqual({
        ok: true,
      });
    });
  });

  describe("publishForm / revokeForm", () => {
    it("publishes an allowlist keeping the slug", async () => {
      state.set(
        fakeDb({
          selectQueue: mutateSeating().concat([[fieldRow]]),
          returningRows: [publishedTable],
        }),
      );
      const result = await publishForm("org-1", "tbl1", ["f1"], "u1");
      expect(result).toEqual(publishedTable);
    });

    it("400s on an unknown form field", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[fieldRow]]) }));
      const unknown = await failureOf(() =>
        publishForm("org-1", "tbl1", ["zzz"], "u1"),
      );
      expect(unknown?.message).toBe(
        "Form fields must be live, fillable fields of this table",
      );
    });

    it("400s on duplicate form fields", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating().concat([[fieldRow]]) }));
      const duplicate = await failureOf(() =>
        publishForm("org-1", "tbl1", ["f1", "f1"], "u1"),
      );
      expect(duplicate?.message).toBe("Duplicate form field");
    });

    it("revokes the form", async () => {
      const revoked = { ...tableRow, formSlug: null, formFields: null };
      state.set(
        fakeDb({
          selectQueue: mutateSeating(),
          returningRows: [revoked],
        }),
      );
      expect(await revokeForm("org-1", "tbl1", "u1")).toEqual(revoked);
    });

    it("no-ops when no form is published", async () => {
      state.set(fakeDb({ selectQueue: mutateSeating() }));
      expect(await revokeForm("org-1", "tbl1", "u1")).toEqual(tableRow);
    });
  });

  describe("insertTableRow (csv import seam)", () => {
    it("inserts through a caller-provided transaction", async () => {
      state.set(
        fakeDb({ selectQueue: [[fieldRow]], rows: [{ ...R1, c_f1: "x" }] }),
      );
      const tx = state.get() as never;
      const row = await insertTableRow(tx, "org-1", "tbl1", { f1: "x" }, "u1");
      expect(row.id).toBe("r1");
    });
  });
});
