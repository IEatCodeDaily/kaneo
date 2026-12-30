import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createDataTable } from "../../../apps/api/src/data-table/controllers";
import * as relations from "../../../apps/api/src/data-table/relations";
import * as store from "../../../apps/api/src/data-table/store";
import db, { schema } from "../../../apps/api/src/database";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace } from "./harness";

const root = (org: string) => `/api/data-table/organization/${org}`;
const json = (method: string, body?: unknown): RequestInit =>
  body === undefined
    ? { method }
    : {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      };

const timestamps = () => ({
  createdAt: expect.any(String),
  updatedAt: expect.any(String),
});

const emptyViewConfig = {
  filters: [],
  sort: null,
  groupFieldId: null,
  hiddenFields: [],
  fieldOrder: [],
  columnWidths: {},
  rowHeight: "compact",
  frozenColumns: 0,
  summaries: {},
  showSystemFields: false,
};

const sha256Hex = /^[0-9a-f]{64}$/;

type ExpectedResponse =
  | { kind: "json"; body: unknown }
  | { kind: "text"; body: string };

const jsonBody = (body: unknown): ExpectedResponse => ({ kind: "json", body });
const textBody = (body: string): ExpectedResponse => ({ kind: "text", body });

const tableRowShape = (
  org: string,
  overrides: {
    id: unknown;
    name: string;
    slug: string;
    icon?: string | null;
    orgPrivilege?: string | null;
    deletedAt?: unknown;
    formSlug?: unknown;
    formFields?: string[] | null;
  },
) => ({
  id: overrides.id,
  organizationId: org,
  name: overrides.name,
  slug: overrides.slug,
  icon: overrides.icon ?? null,
  orgPrivilege: overrides.orgPrivilege ?? null,
  deletedAt: overrides.deletedAt === undefined ? null : overrides.deletedAt,
  formSlug: overrides.formSlug === undefined ? null : overrides.formSlug,
  formFields: overrides.formFields ?? null,
  ...timestamps(),
});

const fieldRowShape = (
  tableId: string,
  overrides: {
    id: unknown;
    name: string;
    position: number;
    type: string;
    options?: unknown;
    deletedAt?: unknown;
  },
) => ({
  id: overrides.id,
  tableId,
  name: overrides.name,
  position: overrides.position,
  type: overrides.type,
  options: overrides.options === undefined ? null : overrides.options,
  deletedAt: overrides.deletedAt === undefined ? null : overrides.deletedAt,
  ...timestamps(),
});

const dataRowShape = (
  userId: string,
  overrides: {
    id: unknown;
    position: number;
    values: Record<string, unknown>;
    deletedAt?: unknown;
  },
) => ({
  id: overrides.id,
  position: overrides.position,
  createdBy: userId,
  updatedBy: userId,
  deletedAt: overrides.deletedAt === undefined ? null : overrides.deletedAt,
  values: overrides.values,
  ...timestamps(),
});

async function seed(tablesEnabled = true, dashboardsEnabled = true) {
  const member = await createOrganizationMember({ role: "owner" });
  const org = member.organization.id;
  await db
    .update(schema.organizationTable)
    .set({ tablesEnabled, dashboardsEnabled })
    .where(eq(schema.organizationTable.id, org));
  return { ...member, org, path: root(org) };
}

async function request(
  face: typeof effectFace,
  path: string,
  init: RequestInit,
  status: number,
) {
  const response = await face(path, init);
  const text = await response.text();
  const label = `${init.method} ${path}`;
  expect(response.headers.get("x-kaneo-face"), label).toBe("effect");
  expect(response.status, `${label}: ${text}`).toBe(status);
  return {
    rawHeaders: response.headers,
    text,
  };
}

async function compare(
  path: string,
  init: RequestInit,
  status: number,
  expected: ExpectedResponse,
) {
  const effect = await request(effectFace, path, init, status);
  if (expected.kind === "json") {
    expect(
      effect.rawHeaders.get("content-type"),
      `content-type for ${init.method} ${path}`,
    ).toBe("application/json");
    expect(
      JSON.parse(effect.text),
      `expected body for ${init.method} ${path}`,
    ).toEqual(expected.body);
  } else {
    expect(effect.text, `expected body for ${init.method} ${path}`).toBe(
      expected.body,
    );
  }
  return { text: effect.text, headers: effect.rawHeaders };
}

type LifecycleContext = {
  org: string;
  orgSlug: string;
  userId: string;
  send: <T = unknown>(
    method: string,
    suffix: string,
    body: unknown,
    expected: unknown,
  ) => Promise<T>;
};

async function lifecycle(run: (ctx: LifecycleContext) => Promise<void>) {
  const { user, organization, org, path } = await seed();
  mockAuthenticatedSession(user);
  async function send<T>(
    method: string,
    suffix: string,
    body: unknown,
    expected: unknown,
  ): Promise<T> {
    const result = await request(
      effectFace,
      path + suffix,
      json(method, body),
      200,
    );
    expect(
      result.rawHeaders.get("content-type"),
      `content-type for ${method} ${suffix}`,
    ).toBe("application/json");
    const value = JSON.parse(result.text);
    expect(value, `expected body for ${method} ${suffix}`).toEqual(expected);
    return value;
  }
  await run({ org, orgSlug: organization.slug, userId: user.id, send });
}

type Created = { id: string };

async function ticket(org: string) {
  const { board, columns } = await createBoardFixture({
    organizationId: org,
    slug: "wire",
  });
  if (!board) throw new Error("Missing board fixture");
  const [task] = await db
    .insert(schema.taskTable)
    .values({
      boardId: board.id,
      columnId: columns.todo.id,
      title: "Wire ticket",
    })
    .returning();
  if (!task) throw new Error("Missing ticket fixture");
  return { board, task };
}

describe("API integration: F2-final wave B2 data-table wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("applies authentication, tables, dashboards and validation in that order", async () => {
    const { org, path, user } = await seed(false, false);
    const malformed = { ...json("POST", {}), body: "{" };
    mockAnonymousSession();
    await compare(path, malformed, 401, textBody("Unauthorized"));
    mockAuthenticatedSession(user);
    await compare(
      path,
      malformed,
      404,
      textBody("Tables feature is not enabled"),
    );
    await compare(
      `${path}/dashboards`,
      malformed,
      404,
      textBody("Tables feature is not enabled"),
    );
    await db
      .update(schema.organizationTable)
      .set({ tablesEnabled: true })
      .where(eq(schema.organizationTable.id, org));
    await compare(
      path,
      malformed,
      400,
      textBody("Malformed JSON in request body"),
    );
    await compare(
      `${path}/dashboards`,
      malformed,
      404,
      textBody("Dashboards feature is not enabled"),
    );
    await compare(
      `${path}/dashboards/missing`,
      json("GET"),
      404,
      textBody("Dashboards feature is not enabled"),
    );
  });

  it("creates, lists, renames, trashes, restores and purges tables", async () => {
    await lifecycle(async ({ org, send }) => {
      const table = await send<Created>(
        "POST",
        "",
        { name: "  Stock  ", icon: "Box" },
        tableRowShape(org, {
          id: expect.any(String),
          name: "Stock",
          slug: "stock",
          icon: "Box",
        }),
      );
      const [storedCreated] = await db
        .select()
        .from(schema.dataTableTable)
        .where(eq(schema.dataTableTable.id, table.id));
      expect(storedCreated).toMatchObject({
        id: table.id,
        organizationId: org,
        name: "Stock",
        slug: "stock",
        icon: "Box",
        deletedAt: null,
      });

      const path = `/${table.id}`;
      await send("GET", "", undefined, [
        {
          ...tableRowShape(org, {
            id: table.id,
            name: "Stock",
            slug: "stock",
            icon: "Box",
          }),
          canEdit: true,
        },
      ]);

      await send(
        "PUT",
        path,
        { name: "Inventory", icon: null },
        tableRowShape(org, {
          id: table.id,
          name: "Inventory",
          slug: "stock",
          icon: null,
        }),
      );
      const [storedUpdated] = await db
        .select()
        .from(schema.dataTableTable)
        .where(eq(schema.dataTableTable.id, table.id));
      expect(storedUpdated).toMatchObject({
        id: table.id,
        name: "Inventory",
        icon: null,
        deletedAt: null,
      });

      await send(
        "DELETE",
        path,
        undefined,
        tableRowShape(org, {
          id: table.id,
          name: "Inventory",
          slug: "stock",
          icon: null,
          deletedAt: expect.any(String),
        }),
      );
      const [storedDeleted] = await db
        .select()
        .from(schema.dataTableTable)
        .where(eq(schema.dataTableTable.id, table.id));
      expect(storedDeleted?.deletedAt).toBeInstanceOf(Date);

      await send(
        "POST",
        `${path}/restore`,
        undefined,
        tableRowShape(org, {
          id: table.id,
          name: "Inventory",
          slug: "stock",
          icon: null,
          deletedAt: null,
        }),
      );
      const [storedRestored] = await db
        .select()
        .from(schema.dataTableTable)
        .where(eq(schema.dataTableTable.id, table.id));
      expect(storedRestored?.deletedAt).toBeNull();

      await send(
        "DELETE",
        path,
        undefined,
        tableRowShape(org, {
          id: table.id,
          name: "Inventory",
          slug: "stock",
          icon: null,
          deletedAt: expect.any(String),
        }),
      );
      await send("POST", `${path}/purge`, undefined, { success: true });
      const remaining = await db
        .select()
        .from(schema.dataTableTable)
        .where(eq(schema.dataTableTable.id, table.id));
      expect(remaining).toHaveLength(0);

      await send("GET", "", undefined, []);
    });
  });

  it("keeps dashboard literals ahead of table ids and saves panels", async () => {
    await lifecycle(async ({ org, send }) => {
      const table = await send<Created>(
        "POST",
        "",
        { name: "Stock" },
        tableRowShape(org, {
          id: expect.any(String),
          name: "Stock",
          slug: "stock",
        }),
      );
      const dashboard = await send<Created>(
        "POST",
        "/dashboards",
        { name: "Stats" },
        {
          id: expect.any(String),
          organizationId: org,
          name: "Stats",
          slug: "stats",
          panels: [],
          ...timestamps(),
        },
      );
      const [storedDashboard] = await db
        .select()
        .from(schema.dataTableDashboardTable)
        .where(eq(schema.dataTableDashboardTable.id, dashboard.id));
      expect(storedDashboard).toMatchObject({
        id: dashboard.id,
        organizationId: org,
        name: "Stats",
        slug: "stats",
        panels: [],
      });

      const path = `/dashboards/${dashboard.id}`;
      await send("GET", "/dashboards", undefined, [
        {
          id: dashboard.id,
          organizationId: org,
          name: "Stats",
          slug: "stats",
          panels: [],
          ...timestamps(),
        },
      ]);

      const panels = [
        {
          id: "p",
          title: "Count",
          type: "stat",
          span: 6,
          query: { tableId: table.id, metric: { agg: "count" } },
        },
      ];
      await send(
        "PUT",
        path,
        { name: "Updated", panels },
        {
          id: dashboard.id,
          organizationId: org,
          name: "Updated",
          slug: "stats",
          panels,
          ...timestamps(),
        },
      );
      const [updatedDashboard] = await db
        .select()
        .from(schema.dataTableDashboardTable)
        .where(eq(schema.dataTableDashboardTable.id, dashboard.id));
      expect(updatedDashboard).toMatchObject({
        id: dashboard.id,
        name: "Updated",
        panels,
      });

      await send("GET", path, undefined, {
        id: dashboard.id,
        organizationId: org,
        name: "Updated",
        slug: "stats",
        panels,
        ...timestamps(),
      });
      await send("DELETE", path, undefined, { success: true });
      const deletedDashboards = await db
        .select()
        .from(schema.dataTableDashboardTable)
        .where(eq(schema.dataTableDashboardTable.id, dashboard.id));
      expect(deletedDashboards).toHaveLength(0);

      await send("GET", "/dashboards", undefined, []);
    });
  });

  it("publishes and revokes a form and mutates saved views", async () => {
    await lifecycle(async ({ org, send }) => {
      const table = await send<Created>(
        "POST",
        "",
        { name: "Forms" },
        tableRowShape(org, {
          id: expect.any(String),
          name: "Forms",
          slug: "forms",
        }),
      );
      const path = `/${table.id}`;
      const field = await send<Created>(
        "POST",
        `${path}/fields`,
        { name: "Name", type: "text" },
        fieldRowShape(table.id, {
          id: expect.any(String),
          name: "Name",
          position: 0,
          type: "text",
        }),
      );
      const [storedField] = await db
        .select()
        .from(schema.dataTableFieldTable)
        .where(eq(schema.dataTableFieldTable.id, field.id));
      expect(storedField).toMatchObject({
        id: field.id,
        tableId: table.id,
        name: "Name",
        type: "text",
      });

      const published = await send<{ formSlug: string }>(
        "PUT",
        `${path}/form`,
        { fields: [field.id] },
        tableRowShape(org, {
          id: table.id,
          name: "Forms",
          slug: "forms",
          formSlug: expect.any(String),
          formFields: [field.id],
        }),
      );
      const [storedPublished] = await db
        .select()
        .from(schema.dataTableTable)
        .where(eq(schema.dataTableTable.id, table.id));
      expect(storedPublished).toMatchObject({
        id: table.id,
        formSlug: published.formSlug,
        formFields: [field.id],
      });

      await send(
        "DELETE",
        `${path}/form`,
        undefined,
        tableRowShape(org, {
          id: table.id,
          name: "Forms",
          slug: "forms",
          formSlug: null,
          formFields: null,
        }),
      );
      const [storedRevoked] = await db
        .select()
        .from(schema.dataTableTable)
        .where(eq(schema.dataTableTable.id, table.id));
      expect(storedRevoked).toMatchObject({
        id: table.id,
        formSlug: null,
        formFields: null,
      });

      const views = `${path}/views`;
      const keepView = await send<Created>(
        "POST",
        views,
        { name: "Keep" },
        {
          id: expect.any(String),
          organizationId: org,
          tableId: table.id,
          name: "Keep",
          isDefault: false,
          config: emptyViewConfig,
          ...timestamps(),
        },
      );
      const view = await send<Created>(
        "POST",
        views,
        { name: "Copy" },
        {
          id: expect.any(String),
          organizationId: org,
          tableId: table.id,
          name: "Copy",
          isDefault: false,
          config: emptyViewConfig,
          ...timestamps(),
        },
      );
      await send(
        "PUT",
        `${views}/${view.id}`,
        { name: "Renamed" },
        {
          id: view.id,
          organizationId: org,
          tableId: table.id,
          name: "Renamed",
          isDefault: false,
          config: emptyViewConfig,
          ...timestamps(),
        },
      );
      const [storedRenamedView] = await db
        .select()
        .from(schema.dataTableViewTable)
        .where(eq(schema.dataTableViewTable.id, view.id));
      expect(storedRenamedView).toMatchObject({
        id: view.id,
        name: "Renamed",
        isDefault: false,
      });

      await send("DELETE", `${views}/${view.id}`, undefined, { success: true });
      const deletedViews = await db
        .select()
        .from(schema.dataTableViewTable)
        .where(eq(schema.dataTableViewTable.id, view.id));
      expect(deletedViews).toHaveLength(0);

      await send("GET", views, undefined, [
        {
          id: `grid_${table.id}`,
          organizationId: org,
          tableId: table.id,
          name: "Default",
          isDefault: true,
          config: null,
          ...timestamps(),
        },
        {
          id: keepView.id,
          organizationId: org,
          tableId: table.id,
          name: "Keep",
          isDefault: false,
          config: emptyViewConfig,
          ...timestamps(),
        },
      ]);
    });
  });

  it("converts and reverts a field before restoring and purging it", async () => {
    await lifecycle(async ({ org, userId, send }) => {
      const table = await send<Created>(
        "POST",
        "",
        { name: "History" },
        tableRowShape(org, {
          id: expect.any(String),
          name: "History",
          slug: "history",
        }),
      );
      const path = `/${table.id}`;
      const field = await send<Created>(
        "POST",
        `${path}/fields`,
        { name: "Amount", type: "text" },
        fieldRowShape(table.id, {
          id: expect.any(String),
          name: "Amount",
          position: 0,
          type: "text",
        }),
      );
      const fieldPath = `${path}/fields/${field.id}`;
      await send(
        "PUT",
        fieldPath,
        { type: "number" },
        fieldRowShape(table.id, {
          id: field.id,
          name: "Amount",
          position: 0,
          type: "number",
        }),
      );
      const [convertedField] = await db
        .select()
        .from(schema.dataTableFieldTable)
        .where(eq(schema.dataTableFieldTable.id, field.id));
      expect(convertedField?.type).toBe("number");

      const [event] = await send<(Created & { type: string })[]>(
        "GET",
        `${path}/activity?offset=0&limit=1`,
        undefined,
        [
          {
            id: expect.any(String),
            type: "field_updated",
            rowId: null,
            fieldId: field.id,
            data: {
              name: "Amount",
              fromType: "text",
              toType: "number",
              beforeField: fieldRowShape(table.id, {
                id: field.id,
                name: "Amount",
                position: 0,
                type: "text",
              }),
              afterField: fieldRowShape(table.id, {
                id: field.id,
                name: "Amount",
                position: 0,
                type: "number",
              }),
              beforeColumn: [],
              afterColumn: [],
              tickets: {},
            },
            createdAt: expect.any(String),
            userId,
            userName: "Integration Test User",
            userImage: null,
          },
        ],
      );
      if (!event) throw new Error("Missing field_updated activity event");

      await send("POST", `${path}/activity/${event.id}/revert`, undefined, {
        success: true,
      });
      const [revertedField] = await db
        .select()
        .from(schema.dataTableFieldTable)
        .where(eq(schema.dataTableFieldTable.id, field.id));
      expect(revertedField?.type).toBe("text");

      await send("GET", path, undefined, {
        ...tableRowShape(org, {
          id: table.id,
          name: "History",
          slug: "history",
        }),
        canEdit: true,
        fields: [
          fieldRowShape(table.id, {
            id: field.id,
            name: "Amount",
            position: 0,
            type: "text",
          }),
        ],
        rows: [],
        total: 0,
        tickets: {},
      });

      await send("DELETE", fieldPath, undefined, { success: true });
      const [trashedField] = await db
        .select()
        .from(schema.dataTableFieldTable)
        .where(eq(schema.dataTableFieldTable.id, field.id));
      expect(trashedField?.deletedAt).toBeInstanceOf(Date);

      await send("POST", `${fieldPath}/restore`, undefined, { success: true });
      const [restoredField] = await db
        .select()
        .from(schema.dataTableFieldTable)
        .where(eq(schema.dataTableFieldTable.id, field.id));
      expect(restoredField?.deletedAt).toBeNull();

      await send("DELETE", fieldPath, undefined, { success: true });
      await send("POST", `${fieldPath}/purge`, undefined, { success: true });
      const purgedFields = await db
        .select()
        .from(schema.dataTableFieldTable)
        .where(eq(schema.dataTableFieldTable.id, field.id));
      expect(purgedFields).toHaveLength(0);

      await send("GET", path, undefined, {
        ...tableRowShape(org, {
          id: table.id,
          name: "History",
          slug: "history",
        }),
        canEdit: true,
        fields: [],
        rows: [],
        total: 0,
        tickets: {},
      });
    });
  });

  it("writes rows, cells and comments, imports JSON, queries and restores rows", async () => {
    await lifecycle(async ({ org, userId, send }) => {
      const table = await send<Created>(
        "POST",
        "",
        { name: "Rows" },
        tableRowShape(org, {
          id: expect.any(String),
          name: "Rows",
          slug: "rows",
        }),
      );
      const path = `/${table.id}`;
      const field = await send<Created>(
        "POST",
        `${path}/fields`,
        { name: "Name", type: "text" },
        fieldRowShape(table.id, {
          id: expect.any(String),
          name: "Name",
          position: 0,
          type: "text",
        }),
      );
      const textStoreFields: store.StoreField[] = [
        { id: field.id, type: "text", options: null },
      ];

      const row = await send<Created>(
        "POST",
        `${path}/rows`,
        { values: { [field.id]: "Before" } },
        dataRowShape(userId, {
          id: expect.any(String),
          position: 0,
          values: { [field.id]: "Before" },
        }),
      );
      const storedRow = await store.getRowById(
        db,
        table.id,
        textStoreFields,
        row.id,
      );
      expect(storedRow).toMatchObject({
        id: row.id,
        position: 0,
        values: { [field.id]: "Before" },
      });

      const rowPath = `${path}/rows/${row.id}`;
      await send(
        "PUT",
        `${rowPath}/cells/${field.id}`,
        { value: "After" },
        {
          ...dataRowShape(userId, {
            id: row.id,
            position: 0,
            values: { [field.id]: "After" },
          }),
          tickets: {},
        },
      );
      const updatedRow = await store.getRowById(
        db,
        table.id,
        textStoreFields,
        row.id,
      );
      expect(updatedRow?.values[field.id]).toBe("After");

      const expectedField = fieldRowShape(table.id, {
        id: field.id,
        name: "Name",
        position: 0,
        type: "text",
      });
      const expectedAfterRow = dataRowShape(userId, {
        id: row.id,
        position: 0,
        values: { [field.id]: "After" },
      });
      const expectedGetRow = {
        row: expectedAfterRow,
        fields: [expectedField],
        table: {
          ...tableRowShape(org, {
            id: table.id,
            name: "Rows",
            slug: "rows",
          }),
          fields: [expectedField],
          rows: [expectedAfterRow],
          total: 1,
          tickets: {},
        },
        canEdit: true,
      };
      await send("GET", rowPath, undefined, expectedGetRow);

      const comment = await send<Created>(
        "POST",
        `${path}/comments`,
        { content: "  Note  ", rowId: row.id },
        {
          id: expect.any(String),
          type: "comment_added",
          rowId: row.id,
          fieldId: null,
          data: { title: "After", content: "Note" },
          createdAt: expect.any(String),
          userId,
          userName: "Integration Test User",
          userImage: null,
        },
      );
      const [storedComment] = await db
        .select()
        .from(schema.dataTableActivityTable)
        .where(eq(schema.dataTableActivityTable.id, comment.id));
      expect(storedComment).toMatchObject({
        id: comment.id,
        tableId: table.id,
        rowId: row.id,
        type: "comment_added",
        data: { title: "After", content: "Note" },
      });

      await send(
        "POST",
        `${path}/row-import`,
        {
          csv: "Name\nImported",
          mapping: [field.id],
          preview: false,
        },
        { created: 1, checked: 1, total: 1, errors: [] },
      );
      const allStoredRows = await store.allRows(db, table.id, textStoreFields);
      expect(allStoredRows).toHaveLength(2);
      const importedRow = allStoredRows[1];
      if (!importedRow) throw new Error("Missing imported row in DB");
      expect(importedRow.values[field.id]).toBe("Imported");

      const expectedImportedRow = dataRowShape(userId, {
        id: importedRow.id,
        position: 1,
        values: { [field.id]: "Imported" },
      });
      await send(
        "POST",
        `${path}/row-query`,
        { search: "Imported" },
        {
          rows: [expectedImportedRow],
          total: 1,
          tableTotal: 2,
          summaries: { total: 1 },
          groups: [],
          tickets: {},
        },
      );
      await send(
        "POST",
        `${path}/query`,
        { metric: { agg: "count" } },
        { rows: [{ label: null, value: 2 }] },
      );
      await send("GET", `${path}?offset=1`, undefined, {
        ...tableRowShape(org, {
          id: table.id,
          name: "Rows",
          slug: "rows",
        }),
        canEdit: true,
        fields: [expectedField],
        rows: [expectedImportedRow],
        total: 2,
        tickets: {},
      });

      await send("DELETE", rowPath, undefined, { success: true });
      const trashedPhysical = await db.execute(
        sql`SELECT deleted_at FROM ${store.tableRef(table.id)} WHERE id = ${row.id}`,
      );
      expect(trashedPhysical.rows).toHaveLength(1);
      expect(trashedPhysical.rows[0]?.deleted_at).toBeTruthy();

      await send("POST", `${rowPath}/restore`, undefined, { success: true });
      const restoredPhysical = await db.execute(
        sql`SELECT deleted_at FROM ${store.tableRef(table.id)} WHERE id = ${row.id}`,
      );
      expect(restoredPhysical.rows).toHaveLength(1);
      expect(restoredPhysical.rows[0]?.deleted_at).toBeNull();

      await send("GET", rowPath, undefined, expectedGetRow);
      await send("DELETE", rowPath, undefined, { success: true });
      await send("POST", `${rowPath}/purge`, undefined, { success: true });
      const purgedPhysical = await db.execute(
        sql`SELECT id FROM ${store.tableRef(table.id)} WHERE id = ${row.id}`,
      );
      expect(purgedPhysical.rows).toHaveLength(0);

      await send("GET", path, undefined, {
        ...tableRowShape(org, {
          id: table.id,
          name: "Rows",
          slug: "rows",
        }),
        canEdit: true,
        fields: [expectedField],
        rows: [expectedImportedRow],
        total: 1,
        tickets: {},
      });
    });
  });

  it("links and unlinks a real task, resolving the reverse lookup through task access", async () => {
    await lifecycle(async ({ org, orgSlug, userId, send }) => {
      const { board, task } = await ticket(org);
      const table = await send<Created>(
        "POST",
        "",
        { name: "Tickets" },
        tableRowShape(org, {
          id: expect.any(String),
          name: "Tickets",
          slug: "tickets",
        }),
      );
      const path = `/${table.id}`;
      const row = await send<Created>(
        "POST",
        `${path}/rows`,
        {},
        dataRowShape(userId, {
          id: expect.any(String),
          position: 0,
          values: {},
        }),
      );
      const tickets = `${path}/rows/${row.id}/tickets`;
      const query = `?taskId=${task.id}`;
      await send("POST", tickets + query, undefined, {
        success: true,
        alreadyLinked: false,
      });
      const expectedUrl = `${process.env.KANEO_CLIENT_URL}/dashboard/organization/${orgSlug}/table/${table.id}`;
      const [storedLink] = await db
        .select()
        .from(schema.externalLinkTable)
        .where(
          and(
            eq(schema.externalLinkTable.taskId, task.id),
            eq(schema.externalLinkTable.externalId, row.id),
            eq(schema.externalLinkTable.resourceType, "table_row"),
          ),
        );
      if (!storedLink) throw new Error("Missing linked row externalLink");
      expect(storedLink).toMatchObject({
        taskId: task.id,
        externalId: row.id,
        resourceType: "table_row",
        url: expectedUrl,
        title: "Tickets",
      });

      // Compare reads against the same linked state, including generated URLs.
      await compare(
        `${root(org)}${tickets}`,
        json("GET"),
        200,
        jsonBody([
          {
            id: storedLink.id,
            taskId: task.id,
            url: expectedUrl,
            title: "Tickets",
            taskTitle: "Wire ticket",
            taskStatus: "to-do",
            key: "WIRE-1",
            boardSlug: "wire",
          },
        ]),
      );
      await compare(
        `${root(org)}${path}/fields/draft/tickets?q=Wire&boards=,${board.id},`,
        json("GET"),
        200,
        jsonBody([
          {
            id: task.id,
            key: "WIRE-1",
            title: "Wire ticket",
            status: "to-do",
            boardId: board.id,
            boardSlug: "wire",
          },
        ]),
      );
      await send("GET", `/rows-for-ticket${query}`, undefined, {
        organizationSlug: orgSlug,
        tables: [
          {
            tableId: table.id,
            tableName: "Tickets",
            tableSlug: "tickets",
            icon: null,
            canEdit: true,
            fields: [],
            rows: [
              {
                ...dataRowShape(userId, {
                  id: row.id,
                  position: 0,
                  values: {},
                }),
                linked: true,
              },
            ],
            tickets: {},
          },
        ],
      });
      await send("DELETE", tickets + query, undefined, { success: true });
      const remainingLinks = await db
        .select()
        .from(schema.externalLinkTable)
        .where(
          and(
            eq(schema.externalLinkTable.taskId, task.id),
            eq(schema.externalLinkTable.externalId, row.id),
            eq(schema.externalLinkTable.resourceType, "table_row"),
          ),
        );
      expect(remainingLinks).toHaveLength(0);

      await send("GET", tickets, undefined, []);
    });
  });

  it("filters hidden tables, grades canEdit, and hides privilege denials with 404", async () => {
    const { org, path } = await seed();
    const { user } = await createOrganizationMember();
    await db.insert(schema.organizationMemberTable).values({
      userId: user.id,
      organizationId: org,
      role: "member",
      joinedAt: new Date(),
    });
    mockAuthenticatedSession(user);
    const createdTableIds: Record<string, string> = {};
    for (const orgPrivilege of ["none", "view", "edit"] as const) {
      const table = await createDataTable(org, { name: orgPrivilege }, user.id);
      createdTableIds[orgPrivilege] = table.id;
      await db
        .update(schema.dataTableTable)
        .set({ orgPrivilege })
        .where(eq(schema.dataTableTable.id, table.id));
      const url = `${path}/${table.id}`;
      const [suffix, init] =
        orgPrivilege === "none"
          ? ["", json("GET")]
          : orgPrivilege === "view"
            ? ["/rows", json("POST", {})]
            : ["", json("PUT", { name: "Denied" })];
      await compare(url + suffix, init, 404, textBody("Data table not found"));
      await compare(
        `${url}/fields`,
        json("POST", { name: "" }),
        400,
        jsonBody({
          data: { name: "" },
          error: [
            {
              kind: "validation",
              type: "min_length",
              input: "",
              expected: ">=1",
              received: "0",
              message: "Invalid length: Expected >=1 but received 0",
              requirement: 1,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { name: "" },
                  key: "name",
                  value: "",
                },
              ],
            },
            {
              kind: "schema",
              type: "object",
              expected: '"type"',
              received: "undefined",
              message: 'Invalid key: Expected "type" but received undefined',
              path: [
                {
                  type: "object",
                  origin: "key",
                  input: { name: "" },
                  key: "type",
                },
              ],
            },
          ],
          success: false,
        }),
      );
      if (orgPrivilege === "view") {
        await compare(
          url,
          json("GET"),
          200,
          jsonBody({
            ...tableRowShape(org, {
              id: table.id,
              name: "view",
              slug: "view",
              orgPrivilege: "view",
            }),
            canEdit: false,
            fields: [],
            rows: [],
            total: 0,
            tickets: {},
          }),
        );
        const createdSnapshotTable = tableRowShape(org, {
          id: table.id,
          name: "view",
          slug: "view",
          orgPrivilege: null,
        });
        const { text: archiveText } = await compare(
          `${url}/history-export`,
          json("GET"),
          200,
          jsonBody({
            version: 1,
            tickets: {},
            table: tableRowShape(org, {
              id: table.id,
              name: "view",
              slug: "view",
              orgPrivilege: "view",
            }),
            fields: [],
            rows: [],
            links: [],
            events: [
              {
                id: expect.any(String),
                type: "table_created",
                rowId: null,
                fieldId: null,
                data: { table: createdSnapshotTable },
                createdAt: expect.any(String),
                userId: user.id,
                userName: "Integration Test User",
                userImage: null,
              },
              {
                id: expect.any(String),
                type: "baseline",
                rowId: null,
                fieldId: null,
                data: {
                  table: createdSnapshotTable,
                  fields: [],
                  rows: [],
                  links: [],
                  tickets: {},
                  boundary:
                    "No complete history is claimed before this snapshot",
                },
                createdAt: expect.any(String),
                userId: user.id,
                userName: "Integration Test User",
                userImage: null,
              },
            ],
            historyStartsAt: expect.any(String),
          }),
        );
        const archive = JSON.parse(archiveText) as {
          historyStartsAt: string;
          events: Array<{ createdAt: string }>;
        };
        expect(archive.historyStartsAt).toBe(archive.events[1]?.createdAt);
      }
    }
    if (!createdTableIds.edit || !createdTableIds.view) {
      throw new Error("Missing privilege-test tables");
    }
    await compare(
      path,
      json("GET"),
      200,
      jsonBody([
        {
          ...tableRowShape(org, {
            id: createdTableIds.edit,
            name: "edit",
            slug: "edit",
            orgPrivilege: "edit",
          }),
          canEdit: true,
        },
        {
          ...tableRowShape(org, {
            id: createdTableIds.view,
            name: "view",
            slug: "view",
            orgPrivilege: "view",
          }),
          canEdit: false,
        },
      ]),
    );
    for (const suffix of ["", "/dashboards"]) {
      await compare(
        path + suffix,
        json("POST", { name: "Denied" }),
        403,
        textBody("Insufficient permissions"),
      );
    }
  });

  it("preserves controller failures and task lookup fallback", async () => {
    const { path, user, org } = await seed();
    mockAuthenticatedSession(user);
    const table = await createDataTable(org, { name: "Missing" }, user.id);
    await compare(
      `${path}/dashboards/missing`,
      json("GET"),
      404,
      textBody("Dashboard not found"),
    );
    await compare(
      `${path}/${table.id}/rows/missing`,
      json("GET"),
      404,
      textBody("Record not found"),
    );
    await compare(
      `${path}/rows-for-ticket?taskId=missing`,
      json("GET"),
      400,
      textBody("Organization ID could not be determined"),
    );
    await compare(
      `${path}/rows-for-ticket?taskId=missing&organizationId=${org}`,
      json("GET"),
      404,
      textBody("Resource not found"),
    );
  });

  it("exports rows as raw CSV with the CSV headers", async () => {
    const { path, user } = await seed();
    mockAuthenticatedSession(user);
    const create = async (suffix: string, body: unknown) => {
      const response = await effectFace(path + suffix, json("POST", body));
      expect(response.status, suffix).toBe(200);
      return (await response.json()) as Created;
    };
    const table = await create("", { name: "Stock" });
    const name = await create(`/${table.id}/fields`, {
      name: "Name",
      type: "text",
    });
    await create(`/${table.id}/rows`, { values: { [name.id]: "Widget" } });
    await create(`/${table.id}/rows`, { values: { [name.id]: "Gadget" } });

    const { text: csv, headers } = await compare(
      `${path}/${table.id}/row-export`,
      json("POST", {}),
      200,
      textBody("Name\r\nWidget\r\nGadget"),
    );
    expect(csv).toBe("Name\r\nWidget\r\nGadget");
    expect(headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(headers.get("content-disposition")).toBe(
      'attachment; filename="table.csv"',
    );
  });

  it("serves link options, row links, link mutations and linked rows", async () => {
    await lifecycle(async ({ org, userId, send }) => {
      const source = await send<Created>(
        "POST",
        "",
        { name: "Source" },
        tableRowShape(org, {
          id: expect.any(String),
          name: "Source",
          slug: "source",
        }),
      );
      const target = await send<Created>(
        "POST",
        "",
        { name: "Target" },
        tableRowShape(org, {
          id: expect.any(String),
          name: "Target",
          slug: "target",
        }),
      );
      const sourceName = await send<Created>(
        "POST",
        `/${source.id}/fields`,
        { name: "Name", type: "text" },
        fieldRowShape(source.id, {
          id: expect.any(String),
          name: "Name",
          position: 0,
          type: "text",
        }),
      );
      const targetName = await send<Created>(
        "POST",
        `/${target.id}/fields`,
        { name: "Name", type: "text" },
        fieldRowShape(target.id, {
          id: expect.any(String),
          name: "Name",
          position: 0,
          type: "text",
        }),
      );
      const link = await send<{
        id: string;
        options: { relationId: string; inverseFieldId: string };
        relation: { id: string; sourceFieldId: string; targetFieldId: string };
        inverseField: {
          id: string;
          options: { relationId: string; inverseFieldId: string };
        };
      }>(
        "POST",
        `/${source.id}/fields`,
        {
          name: "Target link",
          type: "link",
          options: { targetTableId: target.id, cardinality: "many-to-many" },
        },
        {
          ...fieldRowShape(source.id, {
            id: expect.any(String),
            name: "Target link",
            position: 1,
            type: "link",
            options: {
              side: "source",
              localMax: "many",
              inverseMax: "many",
              relationId: expect.any(String),
              targetTableId: target.id,
              inverseFieldId: expect.any(String),
            },
          }),
          relation: {
            id: expect.any(String),
            organizationId: org,
            sourceTableId: source.id,
            targetTableId: target.id,
            sourceFieldId: expect.any(String),
            targetFieldId: expect.any(String),
            sourceMax: "many",
            targetMax: "many",
            deletedAt: null,
            ...timestamps(),
          },
          inverseField: fieldRowShape(target.id, {
            id: expect.any(String),
            name: "Source",
            position: 1,
            type: "link",
            options: {
              side: "target",
              localMax: "many",
              inverseMax: "many",
              relationId: expect.any(String),
              targetTableId: source.id,
              inverseFieldId: expect.any(String),
            },
          }),
        },
      );
      const relationId = link.relation.id;
      const inverseFieldId = link.inverseField.id;
      expect(link.options.relationId).toBe(relationId);
      expect(link.options.inverseFieldId).toBe(inverseFieldId);
      expect(link.relation.sourceFieldId).toBe(link.id);
      expect(link.relation.targetFieldId).toBe(inverseFieldId);
      expect(link.inverseField.options.relationId).toBe(relationId);
      expect(link.inverseField.options.inverseFieldId).toBe(link.id);

      const [storedRelation] = await db
        .select()
        .from(schema.dataTableRelationTable)
        .where(eq(schema.dataTableRelationTable.id, relationId));
      expect(storedRelation).toMatchObject({
        id: relationId,
        organizationId: org,
        sourceTableId: source.id,
        targetTableId: target.id,
        sourceFieldId: link.id,
        targetFieldId: inverseFieldId,
        sourceMax: "many",
        targetMax: "many",
        deletedAt: null,
      });

      const emptyLinkCell = {
        kind: "link",
        status: "ok",
        records: [],
        total: 0,
        hasMore: false,
        searchText: "",
        version: expect.stringMatching(sha256Hex),
      };
      const rowA = await send<Created>(
        "POST",
        `/${source.id}/rows`,
        { values: { [sourceName.id]: "A" } },
        dataRowShape(userId, {
          id: expect.any(String),
          position: 0,
          values: { [sourceName.id]: "A", [link.id]: emptyLinkCell },
        }),
      );
      const rowB = await send<Created>(
        "POST",
        `/${target.id}/rows`,
        { values: { [targetName.id]: "B" } },
        dataRowShape(userId, {
          id: expect.any(String),
          position: 0,
          values: { [targetName.id]: "B", [inverseFieldId]: emptyLinkCell },
        }),
      );
      const options = `/${source.id}/fields/${link.id}/link-options`;
      const links = `/${source.id}/rows/${rowA.id}/links/${link.id}`;

      const expectedTargetNameField = fieldRowShape(target.id, {
        id: targetName.id,
        name: "Name",
        position: 0,
        type: "text",
      });
      const expectedInverseField = fieldRowShape(target.id, {
        id: inverseFieldId,
        name: "Source",
        position: 1,
        type: "link",
        options: {
          side: "target",
          localMax: "many",
          inverseMax: "many",
          relationId,
          targetTableId: source.id,
          inverseFieldId: link.id,
        },
      });
      const expectedLinkOptions = {
        records: [{ id: rowB.id, label: "B" }],
        hasMore: false,
        nextCursor: null,
        canLink: true,
        canCreate: true,
        primaryField: expectedTargetNameField,
        fields: [expectedTargetNameField, expectedInverseField],
        targetTableId: target.id,
        localMax: "many",
      };
      await send("GET", options, undefined, expectedLinkOptions);
      await send("GET", `${options}?q=B`, undefined, expectedLinkOptions);
      await send("GET", links, undefined, {
        records: [],
        total: 0,
        hasMore: false,
        nextCursor: null,
        version: expect.stringMatching(sha256Hex),
      });

      const readEdges = async () => {
        const result = await db.execute(
          sql`SELECT source_row_id, target_row_id FROM ${relations.junctionRef(relationId)} ORDER BY position`,
        );
        return result.rows.map((r) => ({
          source: String(r.source_row_id),
          target: String(r.target_row_id),
        }));
      };

      await send(
        "POST",
        links,
        { add: [rowB.id] },
        dataRowShape(userId, {
          id: rowA.id,
          position: 0,
          values: {
            [sourceName.id]: "A",
            [link.id]: {
              kind: "link",
              status: "ok",
              records: [{ id: rowB.id, label: "B", deleted: false }],
              total: 1,
              hasMore: false,
              searchText: "B",
              version: expect.stringMatching(sha256Hex),
            },
          },
        }),
      );
      expect(await readEdges()).toEqual([{ source: rowA.id, target: rowB.id }]);

      await send("GET", links, undefined, {
        records: [{ id: rowB.id, label: "B", deleted: false }],
        total: 1,
        hasMore: false,
        nextCursor: null,
        version: expect.stringMatching(sha256Hex),
      });

      const rowC = await send<Created>(
        "POST",
        `${links}/new-row`,
        { values: { [targetName.id]: "C" } },
        dataRowShape(userId, {
          id: expect.any(String),
          position: 1,
          values: { [targetName.id]: "C", [inverseFieldId]: emptyLinkCell },
        }),
      );
      expect(await readEdges()).toEqual([
        { source: rowA.id, target: rowB.id },
        { source: rowA.id, target: rowC.id },
      ]);

      await send("GET", links, undefined, {
        records: [
          { id: rowB.id, label: "B", deleted: false },
          { id: rowC.id, label: "C", deleted: false },
        ],
        total: 2,
        hasMore: false,
        nextCursor: null,
        version: expect.stringMatching(sha256Hex),
      });

      await send(
        "POST",
        links,
        { remove: [rowB.id] },
        dataRowShape(userId, {
          id: rowA.id,
          position: 0,
          values: {
            [sourceName.id]: "A",
            [link.id]: {
              kind: "link",
              status: "ok",
              records: [{ id: rowC.id, label: "C", deleted: false }],
              total: 1,
              hasMore: false,
              searchText: "C",
              version: expect.stringMatching(sha256Hex),
            },
          },
        }),
      );
      expect(await readEdges()).toEqual([{ source: rowA.id, target: rowC.id }]);

      await send("GET", links, undefined, {
        records: [{ id: rowC.id, label: "C", deleted: false }],
        total: 1,
        hasMore: false,
        nextCursor: null,
        version: expect.stringMatching(sha256Hex),
      });
    });
  });

  it("answers link and export validation failures with the same 400", async () => {
    const { path, user } = await seed();
    mockAuthenticatedSession(user);
    const create = async (suffix: string, body: unknown) => {
      const response = await effectFace(path + suffix, json("POST", body));
      expect(response.status, suffix).toBe(200);
      return (await response.json()) as Created;
    };
    const source = await create("", { name: "Source" });
    const target = await create("", { name: "Target" });
    const sourceName = await create(`/${source.id}/fields`, {
      name: "Name",
      type: "text",
    });
    await create(`/${target.id}/fields`, {
      name: "Name",
      type: "text",
    });
    const link = await create(`/${source.id}/fields`, {
      name: "Target link",
      type: "link",
      options: { targetTableId: target.id, cardinality: "many-to-many" },
    });
    const rowA = await create(`/${source.id}/rows`, {
      values: { [sourceName.id]: "A" },
    });
    const options = `${path}/${source.id}/fields/${link.id}/link-options`;
    const links = `${path}/${source.id}/rows/${rowA.id}/links/${link.id}`;

    const longQuery = "x".repeat(201);
    await compare(
      `${options}?q=${longQuery}`,
      json("GET"),
      400,
      jsonBody({
        data: { q: longQuery },
        error: [
          {
            kind: "validation",
            type: "max_length",
            input: longQuery,
            expected: "<=200",
            received: "201",
            message: "Invalid length: Expected <=200 but received 201",
            requirement: 200,
            path: [
              {
                type: "object",
                origin: "value",
                input: { q: longQuery },
                key: "q",
                value: longQuery,
              },
            ],
          },
        ],
        success: false,
      }),
    );
    await compare(
      `${links}?cursor=abc`,
      json("GET"),
      400,
      jsonBody({
        data: { cursor: "abc" },
        error: [
          {
            kind: "validation",
            type: "regex",
            input: "abc",
            expected: "/^\\d+$/",
            received: '"abc"',
            message: 'Invalid format: Expected /^\\d+$/ but received "abc"',
            requirement: {},
            path: [
              {
                type: "object",
                origin: "value",
                input: { cursor: "abc" },
                key: "cursor",
                value: "abc",
              },
            ],
          },
        ],
        success: false,
      }),
    );
    await compare(
      links,
      json("POST", { add: "not-an-array" }),
      400,
      jsonBody({
        data: { add: "not-an-array" },
        error: [
          {
            kind: "schema",
            type: "array",
            input: "not-an-array",
            expected: "Array",
            received: '"not-an-array"',
            message: 'Invalid type: Expected Array but received "not-an-array"',
            path: [
              {
                type: "object",
                origin: "value",
                input: { add: "not-an-array" },
                key: "add",
                value: "not-an-array",
              },
            ],
          },
        ],
        success: false,
      }),
    );
    await compare(
      `${links}/new-row`,
      json("POST", {}),
      400,
      jsonBody({
        data: {},
        error: [
          {
            kind: "schema",
            type: "strict_object",
            expected: '"values"',
            received: "undefined",
            message: 'Invalid key: Expected "values" but received undefined',
            path: [{ type: "object", origin: "key", input: {}, key: "values" }],
          },
        ],
        success: false,
      }),
    );
    await compare(
      `${path}/${source.id}/row-export`,
      json("POST", { limit: 0 }),
      400,
      jsonBody({
        data: { limit: 0 },
        error: [
          {
            kind: "validation",
            type: "min_value",
            input: 0,
            expected: ">=1",
            received: "0",
            message: "Invalid value: Expected >=1 but received 0",
            requirement: 1,
            path: [
              {
                type: "object",
                origin: "value",
                input: { limit: 0 },
                key: "limit",
                value: 0,
              },
            ],
          },
        ],
        success: false,
      }),
    );
  });

  it("rejects invalid body and query shapes in validation order", async () => {
    const { path } = await seed();
    mockAuthenticatedSession((await createOrganizationMember()).user);
    const longBoards = "a".repeat(10001);
    const bad: [string, string, unknown, ExpectedResponse, number?][] = [
      [
        "POST",
        "",
        { name: " " },
        jsonBody({
          data: { name: " " },
          error: [
            {
              kind: "validation",
              type: "min_length",
              input: "",
              expected: ">=1",
              received: "0",
              message: "Invalid length: Expected >=1 but received 0",
              requirement: 1,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { name: " " },
                  key: "name",
                  value: " ",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/dashboards",
        {},
        jsonBody({
          data: {},
          error: [
            {
              kind: "schema",
              type: "object",
              expected: '"name"',
              received: "undefined",
              message: 'Invalid key: Expected "name" but received undefined',
              path: [{ type: "object", origin: "key", input: {}, key: "name" }],
            },
          ],
          success: false,
        }),
      ],
      [
        "PUT",
        "/dashboards/d",
        { panels: [{ span: 4 }] },
        jsonBody({
          data: { panels: [{ span: 4 }] },
          error: [
            {
              kind: "schema",
              type: "object",
              expected: '"id"',
              received: "undefined",
              message: 'Invalid key: Expected "id" but received undefined',
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { panels: [{ span: 4 }] },
                  key: "panels",
                  value: [{ span: 4 }],
                },
                {
                  type: "array",
                  origin: "value",
                  input: [{ span: 4 }],
                  key: 0,
                  value: { span: 4 },
                },
                {
                  type: "object",
                  origin: "key",
                  input: { span: 4 },
                  key: "id",
                },
              ],
            },
            {
              kind: "schema",
              type: "object",
              expected: '"title"',
              received: "undefined",
              message: 'Invalid key: Expected "title" but received undefined',
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { panels: [{ span: 4 }] },
                  key: "panels",
                  value: [{ span: 4 }],
                },
                {
                  type: "array",
                  origin: "value",
                  input: [{ span: 4 }],
                  key: 0,
                  value: { span: 4 },
                },
                {
                  type: "object",
                  origin: "key",
                  input: { span: 4 },
                  key: "title",
                },
              ],
            },
            {
              kind: "schema",
              type: "object",
              expected: '"type"',
              received: "undefined",
              message: 'Invalid key: Expected "type" but received undefined',
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { panels: [{ span: 4 }] },
                  key: "panels",
                  value: [{ span: 4 }],
                },
                {
                  type: "array",
                  origin: "value",
                  input: [{ span: 4 }],
                  key: 0,
                  value: { span: 4 },
                },
                {
                  type: "object",
                  origin: "key",
                  input: { span: 4 },
                  key: "type",
                },
              ],
            },
            {
              kind: "schema",
              type: "picklist",
              input: 4,
              expected: "(6 | 8 | 9 | 12 | 15 | 16 | 24)",
              received: "4",
              message:
                "Invalid type: Expected (6 | 8 | 9 | 12 | 15 | 16 | 24) but received 4",
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { panels: [{ span: 4 }] },
                  key: "panels",
                  value: [{ span: 4 }],
                },
                {
                  type: "array",
                  origin: "value",
                  input: [{ span: 4 }],
                  key: 0,
                  value: { span: 4 },
                },
                {
                  type: "object",
                  origin: "value",
                  input: { span: 4 },
                  key: "span",
                  value: 4,
                },
              ],
            },
            {
              kind: "schema",
              type: "object",
              expected: '"query"',
              received: "undefined",
              message: 'Invalid key: Expected "query" but received undefined',
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { panels: [{ span: 4 }] },
                  key: "panels",
                  value: [{ span: 4 }],
                },
                {
                  type: "array",
                  origin: "value",
                  input: [{ span: 4 }],
                  key: 0,
                  value: { span: 4 },
                },
                {
                  type: "object",
                  origin: "key",
                  input: { span: 4 },
                  key: "query",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "PUT",
        "/t",
        { name: " " },
        jsonBody({
          data: { name: " " },
          error: [
            {
              kind: "validation",
              type: "min_length",
              input: "",
              expected: ">=1",
              received: "0",
              message: "Invalid length: Expected >=1 but received 0",
              requirement: 1,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { name: " " },
                  key: "name",
                  value: " ",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "PUT",
        "/t/form",
        { fields: [] },
        jsonBody({
          data: { fields: [] },
          error: [
            {
              kind: "validation",
              type: "min_length",
              input: [],
              expected: ">=1",
              received: "0",
              message: "Invalid length: Expected >=1 but received 0",
              requirement: 1,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { fields: [] },
                  key: "fields",
                  value: [],
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/t/views",
        { name: "" },
        jsonBody({
          data: { name: "" },
          error: [
            {
              kind: "validation",
              type: "min_length",
              input: "",
              expected: ">=1",
              received: "0",
              message: "Invalid length: Expected >=1 but received 0",
              requirement: 1,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { name: "" },
                  key: "name",
                  value: "",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "PUT",
        "/t/views/v",
        { extra: true },
        jsonBody({
          data: { extra: true },
          error: [
            {
              kind: "schema",
              type: "strict_object",
              input: "extra",
              expected: "never",
              received: '"extra"',
              message: 'Invalid key: Expected never but received "extra"',
              path: [
                {
                  type: "object",
                  origin: "key",
                  input: { extra: true },
                  key: "extra",
                  value: true,
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/t/row-query",
        { limit: 0 },
        jsonBody({
          data: { limit: 0 },
          error: [
            {
              kind: "validation",
              type: "min_value",
              input: 0,
              expected: ">=1",
              received: "0",
              message: "Invalid value: Expected >=1 but received 0",
              requirement: 1,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { limit: 0 },
                  key: "limit",
                  value: 0,
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/t/row-import",
        {},
        jsonBody({
          data: {},
          error: [
            {
              kind: "schema",
              type: "object",
              expected: '"csv"',
              received: "undefined",
              message: 'Invalid key: Expected "csv" but received undefined',
              path: [{ type: "object", origin: "key", input: {}, key: "csv" }],
            },
            {
              kind: "schema",
              type: "object",
              expected: '"mapping"',
              received: "undefined",
              message: 'Invalid key: Expected "mapping" but received undefined',
              path: [
                { type: "object", origin: "key", input: {}, key: "mapping" },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/t/query",
        { metric: { agg: "unknown" } },
        jsonBody({
          data: { metric: { agg: "unknown" } },
          error: [
            {
              kind: "schema",
              type: "picklist",
              input: "unknown",
              expected: '("count" | "sum" | "avg" | "min" | "max")',
              received: '"unknown"',
              message:
                'Invalid type: Expected ("count" | "sum" | "avg" | "min" | "max") but received "unknown"',
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { metric: { agg: "unknown" } },
                  key: "metric",
                  value: { agg: "unknown" },
                },
                {
                  type: "object",
                  origin: "value",
                  input: { agg: "unknown" },
                  key: "agg",
                  value: "unknown",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/t/fields",
        { type: "invalid", name: "Field" },
        jsonBody({
          data: { type: "invalid", name: "Field" },
          error: [
            {
              kind: "schema",
              type: "picklist",
              input: "invalid",
              expected:
                '("text" | "longtext" | "number" | "percent" | "currency" | "date" | "datetime" | "select" | "multiselect" | "checkbox" | "user" | "url" | "email" | "json" | "link" | "ticket" | "lookup")',
              received: '"invalid"',
              message:
                'Invalid type: Expected ("text" | "longtext" | "number" | "percent" | "currency" | "date" | "datetime" | "select" | "multiselect" | "checkbox" | "user" | "url" | "email" | "json" | "link" | "ticket" | "lookup") but received "invalid"',
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { type: "invalid", name: "Field" },
                  key: "type",
                  value: "invalid",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "PUT",
        "/t/fields/f",
        { name: " " },
        jsonBody({
          data: { name: " " },
          error: [
            {
              kind: "validation",
              type: "min_length",
              input: "",
              expected: ">=1",
              received: "0",
              message: "Invalid length: Expected >=1 but received 0",
              requirement: 1,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { name: " " },
                  key: "name",
                  value: " ",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "GET",
        "/t/activity?offset=-1",
        undefined,
        jsonBody({
          data: { offset: "-1" },
          error: [
            {
              kind: "validation",
              type: "regex",
              input: "-1",
              expected: "/^\\d+$/",
              received: '"-1"',
              message: 'Invalid format: Expected /^\\d+$/ but received "-1"',
              requirement: {},
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { offset: "-1" },
                  key: "offset",
                  value: "-1",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/t/comments",
        { content: " " },
        jsonBody({
          data: { content: " " },
          error: [
            {
              kind: "validation",
              type: "min_length",
              input: "",
              expected: ">=1",
              received: "0",
              message: "Invalid length: Expected >=1 but received 0",
              requirement: 1,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { content: " " },
                  key: "content",
                  value: " ",
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/t/rows",
        { values: [] },
        textBody("You don't have access to this organization"),
        403,
      ],
      [
        "PUT",
        "/t/rows/r/cells/f",
        { value: null, ifVersion: 1 },
        jsonBody({
          data: { value: null, ifVersion: 1 },
          error: [
            {
              kind: "schema",
              type: "string",
              input: 1,
              expected: "string",
              received: "1",
              message: "Invalid type: Expected string but received 1",
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { value: null, ifVersion: 1 },
                  key: "ifVersion",
                  value: 1,
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "GET",
        `/t/fields/f/tickets?boards=${longBoards}`,
        undefined,
        jsonBody({
          data: { boards: longBoards },
          error: [
            {
              kind: "validation",
              type: "max_length",
              input: longBoards,
              expected: "<=10000",
              received: "10001",
              message: "Invalid length: Expected <=10000 but received 10001",
              requirement: 10000,
              path: [
                {
                  type: "object",
                  origin: "value",
                  input: { boards: longBoards },
                  key: "boards",
                  value: longBoards,
                },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "POST",
        "/t/rows/r/tickets",
        undefined,
        jsonBody({
          data: {},
          error: [
            {
              kind: "schema",
              type: "object",
              expected: '"taskId"',
              received: "undefined",
              message: 'Invalid key: Expected "taskId" but received undefined',
              path: [
                { type: "object", origin: "key", input: {}, key: "taskId" },
              ],
            },
          ],
          success: false,
        }),
      ],
      [
        "DELETE",
        "/t/rows/r/tickets",
        undefined,
        jsonBody({
          data: {},
          error: [
            {
              kind: "schema",
              type: "object",
              expected: '"taskId"',
              received: "undefined",
              message: 'Invalid key: Expected "taskId" but received undefined',
              path: [
                { type: "object", origin: "key", input: {}, key: "taskId" },
              ],
            },
          ],
          success: false,
        }),
      ],
    ];
    // Most invalid shapes fail
    // validation (400, before organization access). One shape passes its
    // validator (`values: []` satisfies the record
    // schema) and lands at the outsider 403.
    for (const [method, suffix, body, expected, status = 400] of bad)
      await compare(path + suffix, json(method, body), status, expected);
  });

  it("rejects duplicate query keys before access checks", async () => {
    const { path, user, org } = await seed();
    const { task } = await ticket(org);
    mockAuthenticatedSession(user);
    const dup = `${path}/rows-for-ticket?taskId=${task.id}&taskId=${task.id}`;
    const effect = await effectFace(dup);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(
      JSON.parse(effectText),
      "expected body for duplicate taskId keys",
    ).toEqual({
      data: { taskId: [task.id, task.id] },
      error: [
        {
          kind: "schema",
          type: "string",
          input: [task.id, task.id],
          expected: "string",
          received: "Array",
          message: "Invalid type: Expected string but received Array",
          path: [
            {
              type: "object",
              origin: "value",
              input: { taskId: [task.id, task.id] },
              key: "taskId",
              value: [task.id, task.id],
            },
          ],
        },
      ],
      success: false,
    });
  });

  it("returns 401 anonymous and 403 outsider for every declared method/path", async () => {
    const { path, org } = await seed();
    const { task } = await ticket(org);
    const outsider = await createOrganizationMember();
    const taskQuery = `?taskId=${task.id}`;
    const cases: [string, string, unknown?][] = [
      ["GET", ""],
      ["POST", "", { name: "Valid" }],
      ["GET", "/dashboards"],
      ["POST", "/dashboards", { name: "Valid" }],
      ["GET", "/dashboards/d"],
      ["PUT", "/dashboards/d", {}],
      ["DELETE", "/dashboards/d"],
      ["GET", `/rows-for-ticket${taskQuery}`],
      ["GET", "/t"],
      ["PUT", "/t", {}],
      ["DELETE", "/t"],
      ["PUT", "/t/form", { fields: ["f"] }],
      ["DELETE", "/t/form"],
      ["POST", "/t/purge"],
      ["POST", "/t/restore"],
      ["GET", "/t/views"],
      ["POST", "/t/views", { name: "Valid" }],
      ["PUT", "/t/views/v", {}],
      ["DELETE", "/t/views/v"],
      ["POST", "/t/row-query", {}],
      ["POST", "/t/row-import", { csv: "x", mapping: ["f"] }],
      ["POST", "/t/query", { metric: { agg: "count" } }],
      ["POST", "/t/fields", { name: "Valid", type: "text" }],
      ["PUT", "/t/fields/f", {}],
      ["DELETE", "/t/fields/f"],
      ["GET", "/t/activity"],
      ["GET", "/t/history-export"],
      ["POST", "/t/comments", { content: "Valid" }],
      ["POST", "/t/activity/a/revert"],
      ["POST", "/t/rows", {}],
      ["DELETE", "/t/rows/r"],
      ["PUT", "/t/rows/r/cells/f", { value: "x" }],
      ["GET", "/t/rows/r"],
      ["POST", "/t/rows/r/restore"],
      ["POST", "/t/rows/r/purge"],
      ["POST", "/t/fields/f/restore"],
      ["POST", "/t/fields/f/purge"],
      ["GET", "/t/fields/f/tickets"],
      ["GET", "/t/rows/r/tickets"],
      ["POST", `/t/rows/r/tickets${taskQuery}`],
      ["DELETE", `/t/rows/r/tickets${taskQuery}`],
      ["POST", "/t/row-export", {}],
      ["GET", "/t/fields/f/link-options"],
      ["GET", "/t/rows/r/links/f"],
      ["POST", "/t/rows/r/links/f", { add: ["x"] }],
      ["POST", "/t/rows/r/links/f/new-row", { values: {} }],
    ];
    for (const [method, suffix, body] of cases) {
      mockAnonymousSession();
      await compare(
        path + suffix,
        json(method, body),
        401,
        textBody("Unauthorized"),
      );
      mockAuthenticatedSession(outsider.user);
      await compare(
        path + suffix,
        json(method, body),
        403,
        textBody("You don't have access to this organization"),
      );
    }
  });
});
