import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createDataTable } from "../../../apps/api/src/data-table/controllers";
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
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

const root = (org: string) => `/api/data-table/organization/${org}`;
const json = (method: string, body?: unknown): RequestInit =>
  body === undefined
    ? { method }
    : {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      };

async function seed(tablesEnabled = true, dashboardsEnabled = true) {
  const member = await createOrganizationMember({ role: "owner" });
  const org = member.organization.id;
  await db
    .update(schema.organizationTable)
    .set({ tablesEnabled, dashboardsEnabled })
    .where(eq(schema.organizationTable.id, org));
  return { ...member, org, path: root(org) };
}

// Reads and refusals share the exact same seed. Mutations below replay the
// same sequence in fresh organizations; never let a Hono write seed Effect.
async function request(
  face: typeof honoFace,
  path: string,
  init: RequestInit,
  status: number,
) {
  const response = await face(path, init);
  const text = await response.text();
  const label = `${init.method} ${path}`;
  expect(response.headers.get("x-kaneo-face"), label).toBe(
    face === effectFace ? "effect" : null,
  );
  expect(response.status, `${label}: ${text}`).toBe(status);
  return { status: response.status, headers: sortedHeaders(response), text };
}

async function compare(path: string, init: RequestInit, status: number) {
  const hono = await request(honoFace, path, init, status);
  const effect = await request(effectFace, path, init, status);
  expect(effect, path).toEqual(hono);
  return effect.text;
}

const normalize = normalizeBody([
  "id",
  "createdAt",
  "updatedAt",
  "deletedAt",
  "formSlug",
  // Link version is a sha256 over relation ids/timestamps: per-fixture.
  "version",
]);

async function lifecycle(
  run: (
    send: <T = unknown>(
      method: string,
      suffix: string,
      body?: unknown,
    ) => Promise<T>,
    org: string,
  ) => Promise<void>,
) {
  async function replay(face: typeof honoFace) {
    const { user, organization, org, path } = await seed();
    mockAuthenticatedSession(user);
    const responses: (Awaited<ReturnType<typeof request>> & {
      method: string;
    })[] = [];
    // Field ids occur as object keys in row.values and inside formFields.
    // Substitute actual fixture ids (not arbitrary strings or whole objects).
    const ids = [org, organization.slug, user.id];
    // Ids the server mints inside payloads (relation ids, inverse field ids)
    // are not response ids, so collect every *Id string the same way.
    function collectIds(value: unknown): void {
      if (Array.isArray(value)) {
        for (const item of value) collectIds(item);
        return;
      }
      if (!value || typeof value !== "object") return;
      for (const [key, inner] of Object.entries(value)) {
        const isId = key.endsWith("Id");
        if (isId && typeof inner === "string") {
          ids.push(inner);
        } else {
          collectIds(inner);
        }
      }
    }
    async function send<T>(
      method: string,
      suffix: string,
      body?: unknown,
    ): Promise<T> {
      const result = await request(
        face,
        path + suffix,
        json(method, body),
        200,
      );
      const value = JSON.parse(result.text);
      if (method === "POST" && value.id) ids.push(value.id);
      collectIds(value);
      const text = ids.reduce(
        (out, id, i) => out.replaceAll(id, `@${i}`),
        result.text,
      );
      responses.push({ ...result, method, text: normalize(text) });
      return value;
    }
    await run(send, org);
    return responses;
  }
  const hono = await replay(honoFace);
  const effect = await replay(effectFace);
  expect(effect).toEqual(hono);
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
    await compare(path, malformed, 401);
    mockAuthenticatedSession(user);
    expect(await compare(path, malformed, 404)).toBe(
      "Tables feature is not enabled",
    );
    expect(await compare(`${path}/dashboards`, malformed, 404)).toBe(
      "Tables feature is not enabled",
    );
    await db
      .update(schema.organizationTable)
      .set({ tablesEnabled: true })
      .where(eq(schema.organizationTable.id, org));
    expect(await compare(path, malformed, 400)).toBe(
      "Malformed JSON in request body",
    );
    expect(await compare(`${path}/dashboards`, malformed, 404)).toBe(
      "Dashboards feature is not enabled",
    );
    expect(await compare(`${path}/dashboards/missing`, json("GET"), 404)).toBe(
      "Dashboards feature is not enabled",
    );
  });

  it("creates, lists, renames, trashes, restores and purges tables", async () => {
    await lifecycle(async (send) => {
      const table = await send<Created>("POST", "", {
        name: "  Stock  ",
        icon: "Box",
      });
      const path = `/${table.id}`;
      expect(await send("GET", "")).toMatchObject([
        { id: table.id, name: "Stock", canEdit: true },
      ]);
      expect(
        await send("PUT", path, { name: "Inventory", icon: null }),
      ).toMatchObject({ name: "Inventory", icon: null });
      await send("DELETE", path);
      expect(await send("POST", `${path}/restore`)).toMatchObject({
        deletedAt: null,
      });
      await send("DELETE", path);
      await send("POST", `${path}/purge`);
      expect(await send("GET", "")).toEqual([]);
    });
  });

  it("keeps dashboard literals ahead of table ids and saves panels", async () => {
    await lifecycle(async (send) => {
      const table = await send<Created>("POST", "", { name: "Stock" });
      const dashboard = await send<Created>("POST", "/dashboards", {
        name: "Stats",
      });
      const path = `/dashboards/${dashboard.id}`;
      expect(await send("GET", "/dashboards")).toMatchObject([
        { id: dashboard.id },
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
      await send("PUT", path, { name: "Updated", panels });
      expect(await send("GET", path)).toMatchObject({
        name: "Updated",
        panels,
      });
      await send("DELETE", path);
      expect(await send("GET", "/dashboards")).toEqual([]);
    });
  });

  it("publishes and revokes a form and mutates saved views", async () => {
    await lifecycle(async (send) => {
      const table = await send<Created>("POST", "", { name: "Forms" });
      const path = `/${table.id}`;
      const field = await send<Created>("POST", `${path}/fields`, {
        name: "Name",
        type: "text",
      });
      expect(
        await send("PUT", `${path}/form`, { fields: [field.id] }),
      ).toMatchObject({ formSlug: expect.any(String), formFields: [field.id] });
      expect(await send("DELETE", `${path}/form`)).toMatchObject({
        formSlug: null,
      });
      const views = `${path}/views`;
      await send("POST", views, { name: "Keep" });
      const view = await send<Created>("POST", views, { name: "Copy" });
      expect(
        await send("PUT", `${views}/${view.id}`, { name: "Renamed" }),
      ).toMatchObject({ name: "Renamed" });
      await send("DELETE", `${views}/${view.id}`);
      expect(await send("GET", views)).not.toContainEqual(
        expect.objectContaining({ id: view.id }),
      );
    });
  });

  it("converts and reverts a field before restoring and purging it", async () => {
    await lifecycle(async (send) => {
      const table = await send<Created>("POST", "", { name: "History" });
      const path = `/${table.id}`;
      const field = await send<Created>("POST", `${path}/fields`, {
        name: "Amount",
        type: "text",
      });
      const fieldPath = `${path}/fields/${field.id}`;
      await send("PUT", fieldPath, { type: "number" });
      const [event] = await send<(Created & { type: string })[]>(
        "GET",
        `${path}/activity?offset=0&limit=1`,
      );
      expect(event?.type).toBe("field_updated");
      await send("POST", `${path}/activity/${event?.id}/revert`);
      expect(await send("GET", path)).toMatchObject({
        fields: [{ type: "text" }],
      });
      await send("DELETE", fieldPath);
      await send("POST", `${fieldPath}/restore`);
      await send("DELETE", fieldPath);
      await send("POST", `${fieldPath}/purge`);
      expect(await send("GET", path)).toMatchObject({ fields: [] });
    });
  });

  it("writes rows, cells and comments, imports JSON, queries and restores rows", async () => {
    await lifecycle(async (send) => {
      const table = await send<Created>("POST", "", { name: "Rows" });
      const path = `/${table.id}`;
      const field = await send<Created>("POST", `${path}/fields`, {
        name: "Name",
        type: "text",
      });
      const row = await send<Created>("POST", `${path}/rows`, {
        values: { [field.id]: "Before" },
      });
      const rowPath = `${path}/rows/${row.id}`;
      await send("PUT", `${rowPath}/cells/${field.id}`, { value: "After" });
      expect(await send("GET", rowPath)).toMatchObject({
        row: { values: { [field.id]: "After" } },
      });
      expect(
        await send("POST", `${path}/comments`, {
          content: "  Note  ",
          rowId: row.id,
        }),
      ).toMatchObject({ data: { content: "Note" }, rowId: row.id });
      expect(
        await send("POST", `${path}/row-import`, {
          csv: "Name\nImported",
          mapping: [field.id],
          preview: false,
        }),
      ).toMatchObject({ created: 1 });
      expect(
        await send("POST", `${path}/row-query`, { search: "Imported" }),
      ).toMatchObject({ total: 1 });
      await send("POST", `${path}/query`, { metric: { agg: "count" } });
      expect(await send("GET", `${path}?offset=1`)).toMatchObject({
        rows: [{ values: { [field.id]: "Imported" } }],
      });
      await send("DELETE", rowPath);
      await send("POST", `${rowPath}/restore`);
      await send("GET", rowPath);
      await send("DELETE", rowPath);
      await send("POST", `${rowPath}/purge`);
      expect(await send("GET", path)).toMatchObject({ total: 1 });
    });
  });

  it("links and unlinks a real task, resolving the reverse lookup through task access", async () => {
    await lifecycle(async (send, org) => {
      const { board, task } = await ticket(org);
      const table = await send<Created>("POST", "", { name: "Tickets" });
      const path = `/${table.id}`;
      const row = await send<Created>("POST", `${path}/rows`, {});
      const tickets = `${path}/rows/${row.id}/tickets`;
      const query = `?taskId=${task.id}`;
      await send("POST", tickets + query);
      // Compare reads against the same linked state, including generated URLs.
      expect(
        JSON.parse(await compare(`${root(org)}${tickets}`, json("GET"), 200)),
      ).toMatchObject([{ taskId: task.id }]);
      expect(
        JSON.parse(
          await compare(
            `${root(org)}${path}/fields/draft/tickets?q=Wire&boards=,${board.id},`,
            json("GET"),
            200,
          ),
        ),
      ).toMatchObject([{ id: task.id }]);
      expect(await send("GET", `/rows-for-ticket${query}`)).toMatchObject({
        tables: [{ tableId: table.id, rows: [{ linked: true }] }],
      });
      await send("DELETE", tickets + query);
      expect(await send("GET", tickets)).toEqual([]);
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
    for (const orgPrivilege of ["none", "view", "edit"] as const) {
      const table = await createDataTable(org, { name: orgPrivilege }, user.id);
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
      expect(await compare(url + suffix, init, 404)).toBe(
        "Data table not found",
      );
      await compare(`${url}/fields`, json("POST", { name: "" }), 400);
      if (orgPrivilege === "view") {
        await compare(url, json("GET"), 200);
        const archive = JSON.parse(
          await compare(`${url}/history-export`, json("GET"), 200),
        );
        expect(archive.table.id).toBe(table.id);
      }
    }
    expect(JSON.parse(await compare(path, json("GET"), 200))).toMatchObject([
      { name: "edit", canEdit: true },
      { name: "view", canEdit: false },
    ]);
    for (const suffix of ["", "/dashboards"]) {
      expect(
        await compare(path + suffix, json("POST", { name: "Denied" }), 403),
      ).toBe("Insufficient permissions");
    }
  });

  it("preserves controller failures and task lookup fallback", async () => {
    const { path, user, org } = await seed();
    mockAuthenticatedSession(user);
    const table = await createDataTable(org, { name: "Missing" }, user.id);
    expect(await compare(`${path}/dashboards/missing`, json("GET"), 404)).toBe(
      "Dashboard not found",
    );
    expect(
      await compare(`${path}/${table.id}/rows/missing`, json("GET"), 404),
    ).toBe("Record not found");
    await compare(`${path}/rows-for-ticket?taskId=missing`, json("GET"), 400);
    await compare(
      `${path}/rows-for-ticket?taskId=missing&organizationId=${org}`,
      json("GET"),
      404,
    );
  });

  it("exports rows as raw CSV with the hono headers - both faces", async () => {
    const { path, user } = await seed();
    mockAuthenticatedSession(user);
    const create = async (suffix: string, body: unknown) => {
      const response = await honoFace(path + suffix, json("POST", body));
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

    const csv = await compare(
      `${path}/${table.id}/row-export`,
      json("POST", {}),
      200,
    );
    expect(csv).toContain("Widget");
    expect(csv).toContain("Gadget");
    const response = await honoFace(
      `${path}/${table.id}/row-export`,
      json("POST", {}),
    );
    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="table.csv"',
    );
  });

  it("serves link options, row links, link mutations and linked rows - both faces", async () => {
    await lifecycle(async (send) => {
      const source = await send<Created>("POST", "", { name: "Source" });
      const target = await send<Created>("POST", "", { name: "Target" });
      const sourceName = await send<Created>("POST", `/${source.id}/fields`, {
        name: "Name",
        type: "text",
      });
      const targetName = await send<Created>("POST", `/${target.id}/fields`, {
        name: "Name",
        type: "text",
      });
      const link = await send<Created>("POST", `/${source.id}/fields`, {
        name: "Target link",
        type: "link",
        options: { targetTableId: target.id, cardinality: "many-to-many" },
      });
      const rowA = await send<Created>("POST", `/${source.id}/rows`, {
        values: { [sourceName.id]: "A" },
      });
      const rowB = await send<Created>("POST", `/${target.id}/rows`, {
        values: { [targetName.id]: "B" },
      });
      const options = `/${source.id}/fields/${link.id}/link-options`;
      const links = `/${source.id}/rows/${rowA.id}/links/${link.id}`;

      expect(await send("GET", options)).toMatchObject({
        canLink: true,
        canCreate: true,
      });
      expect(await send("GET", `${options}?q=B`)).toMatchObject({
        records: [{ id: rowB.id }],
      });
      expect(await send("GET", links)).toMatchObject({ total: 0, records: [] });
      await send("POST", links, { add: [rowB.id] });
      expect(await send("GET", links)).toMatchObject({
        total: 1,
        records: [{ id: rowB.id }],
      });
      await send("POST", `${links}/new-row`, {
        values: { [targetName.id]: "C" },
      });
      expect(await send("GET", links)).toMatchObject({ total: 2 });
      await send("POST", links, { remove: [rowB.id] });
      expect(await send("GET", links)).toMatchObject({ total: 1 });
    });
  });

  it("answers link and export validation failures with the same 400 - both faces", async () => {
    const { path, user } = await seed();
    mockAuthenticatedSession(user);
    const create = async (suffix: string, body: unknown) => {
      const response = await honoFace(path + suffix, json("POST", body));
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

    await compare(`${options}?q=${"x".repeat(201)}`, json("GET"), 400);
    await compare(`${links}?cursor=abc`, json("GET"), 400);
    await compare(links, json("POST", { add: "not-an-array" }), 400);
    await compare(`${links}/new-row`, json("POST", {}), 400);
    await compare(
      `${path}/${source.id}/row-export`,
      json("POST", { limit: 0 }),
      400,
    );
  });

  it("rejects invalid body and query shapes at the hono chain stage order", async () => {
    const { path } = await seed();
    mockAuthenticatedSession((await createOrganizationMember()).user);
    const bad: [string, string, unknown?][] = [
      ["POST", "", { name: " " }],
      ["POST", "/dashboards", {}],
      ["PUT", "/dashboards/d", { panels: [{ span: 4 }] }],
      ["PUT", "/t", { name: " " }],
      ["PUT", "/t/form", { fields: [] }],
      ["POST", "/t/views", { name: "" }],
      ["PUT", "/t/views/v", { extra: true }],
      ["POST", "/t/row-query", { limit: 0 }],
      ["POST", "/t/row-import", {}],
      ["POST", "/t/query", { metric: { agg: "unknown" } }],
      ["POST", "/t/fields", { type: "invalid", name: "Field" }],
      ["PUT", "/t/fields/f", { name: " " }],
      ["GET", "/t/activity?offset=-1"],
      ["POST", "/t/comments", { content: " " }],
      ["POST", "/t/rows", { values: [] }, 403],
      ["PUT", "/t/rows/r/cells/f", { value: null, ifVersion: 1 }],
      ["GET", `/t/fields/f/tickets?boards=${"a".repeat(10001)}`],
      ["POST", "/t/rows/r/tickets"],
      ["DELETE", "/t/rows/r/tickets"],
    ];
    // Statuses pinned from the hono chain: most invalid shapes fail
    // validation (400, before organization access). One shape passes its
    // validator on the hono face (`values: []` satisfies the record
    // schema) and lands at the outsider 403.
    for (const [method, suffix, body, status = 400] of bad)
      await compare(path + suffix, json(method, body), status);
  });

  it("rejects duplicate query keys exactly like the hono validator", async () => {
    const { path, user, org } = await seed();
    const { task } = await ticket(org);
    mockAuthenticatedSession(user);
    // hono's validator turns duplicate query keys into ARRAYS and
    // v.string() rejects them -> 400 BEFORE any access check, on both
    // faces. The executor replay builds the same array shape, so a
    // last-wins flatten cannot split authorization from the validated id.
    const dup = `${path}/rows-for-ticket?taskId=${task.id}&taskId=${task.id}`;
    const hono = await honoFace(dup);
    const effect = await effectFace(dup);
    const honoText = await hono.text();
    const effectText = await effect.text();
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe(honoText);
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
      await compare(path + suffix, json(method, body), 401);
      mockAuthenticatedSession(outsider.user);
      await compare(path + suffix, json(method, body), 403);
    }
  });
});
