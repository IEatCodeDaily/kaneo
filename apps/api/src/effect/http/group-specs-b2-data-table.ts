import { Effect } from "effect";
import { HTTPException } from "../../http-exception";
import * as v from "valibot";
import { panelSchema } from "../../data-table";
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
  getRowTickets,
  linkRowToTask,
  listDashboards,
  listDataTables,
  listRowsForTask,
  listTableActivity,
  listTicketOptions,
  publishForm,
  purgeDataTable,
  queryDataTable,
  queryTableRows,
  restoreDataTable,
  revertTableActivity,
  revokeForm,
  softDeleteDataTable,
  unlinkRowTask,
  updateDashboard,
  updateDataTable,
  updateTableCell,
  updateTableField,
} from "../../data-table/controllers";
import { csvImportSchema, importCsvEffect } from "../../data-table/csv";
import { FIELD_TYPES } from "../../data-table/fields";
import * as links from "../../data-table/link-controllers";
import {
  assertDashboardsEnabled,
  assertTablesEnabled,
} from "../../data-table/require-tables-enabled";

import { rowQuerySchema } from "../../data-table/row-query";
import * as views from "../../data-table/views";

import {
  listAccessibleResourceIds,
  type ResourcePrivilege,
  requireResourcePrivilege,
} from "../../resource-access";
import { organizationAccess } from "../../utils/organization-access-middleware";
import type { EndpointSpec, GroupSpec } from "./group-factory";
import { lateJson, lateQuery } from "./group-specs-c3-initiative";

// KFL-438 B2 + B3: registration order follows data-table/index.ts. CSV export
// answers a raw response; the four link routes validate only after privilege.
const fromOrg: EndpointSpec["orgSources"] = [
  { type: "param", key: "organizationId" },
];
const writePermission = { organization: ["update"] };
const tablesEnabledGuard = async (params: Record<string, string>) => {
  await assertTablesEnabled(params.organizationId ?? "");
};
const dashboardsGuard = async (params: Record<string, string>) => {
  await assertDashboardsEnabled(params.organizationId ?? "");
};

// Preserve thrown HTTPExceptions on the error channel of plain async controllers.
const controller = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error: unknown) => error });

type Privilege = Exclude<ResourcePrivilege, "none">;
const assertTablePrivilege = async (
  organizationId: string,
  tableId: string,
  userId: string,
  required: Privilege,
) => {
  const allowed = await requireResourcePrivilege({
    organizationId,
    resourceType: "table",
    resourceId: tableId,
    userId,
    required,
  });
  if (!allowed)
    throw new HTTPException(404, { message: "Data table not found" });
};
const requireTablePrivilege = (
  organizationId: string,
  tableId: string,
  userId: string,
  required: Privilege,
) =>
  Effect.tryPromise({
    try: () => assertTablePrivilege(organizationId, tableId, userId, required),
    catch: (error: unknown) => error,
  });

// The executor has already validated the request and checked membership.
// Defer the handler itself until the resource check has succeeded.
type Inputs = Parameters<EndpointSpec["core"]>[0];
const tableCore =
  (
    required: Privilege,
    handler: (
      input: Inputs & { tableId: string },
    ) => ReturnType<EndpointSpec["core"]>,
  ): EndpointSpec["core"] =>
  (input) =>
    Effect.gen(function* () {
      const tableId = input.params.tableId ?? "";
      yield* requireTablePrivilege(
        input.organizationId,
        tableId,
        input.userId,
        required,
      );
      return yield* handler({ ...input, tableId });
    });

const nonEmptyName = v.pipe(v.string(), v.trim(), v.minLength(1));

const metricSchema = v.object({
  agg: v.picklist(["count", "sum", "avg", "min", "max"]),
  fieldId: v.optional(v.string()),
});
const groupBySchema = v.object({
  fieldId: v.string(),
  bucket: v.optional(v.picklist(["day", "week", "month"])),
});
const filterSchema = v.object({
  fieldId: v.string(),
  op: v.picklist(["eq", "neq", "in", "lt", "lte", "gt", "gte", "isEmpty"]),
  value: v.optional(v.unknown()),
});
const querySpecSchema = v.object({
  metric: metricSchema,
  groupBy: v.optional(groupBySchema),
  // Caps keep generated SQL (and jsonb panels) bounded.
  filters: v.optional(v.pipe(v.array(filterSchema), v.maxLength(50))),
  limit: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(500)),
  ),
});

// The four link routes' payload schemas, copied verbatim from the hono
// validators (they run after the table privilege check, see the probe hooks).
const linkOptionsQuery = v.object({
  q: v.optional(v.pipe(v.string(), v.maxLength(200))),
  cursor: v.optional(v.pipe(v.string(), v.maxLength(4000))),
});
const rowLinksQuery = v.object({
  cursor: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d+$/),
      v.transform(Number),
      v.integer(),
      v.minValue(0),
      v.maxValue(Number.MAX_SAFE_INTEGER),
    ),
  ),
});
const linkMutationSchema = v.strictObject({
  add: v.optional(v.pipe(v.array(v.string()), v.maxLength(100))),
  remove: v.optional(v.pipe(v.array(v.string()), v.maxLength(100))),
  ifVersion: v.optional(v.string()),
});
const linkedRowSchema = v.strictObject({
  values: v.record(v.string(), v.unknown()),
  ifVersion: v.optional(v.string()),
});
type LinkOptionsQuery = v.InferOutput<typeof linkOptionsQuery>;
type RowLinksQuery = v.InferOutput<typeof rowLinksQuery>;
type LinkMutation = v.InferOutput<typeof linkMutationSchema>;
type LinkedRow = v.InferOutput<typeof linkedRowSchema>;

export const dataTableSpec: GroupSpec = {
  id: "data-table",
  prefix: "/api/data-table",
  endpoints: [
    {
      id: "listDataTables",
      method: "GET",
      path: "/organization/:organizationId",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: ({ organizationId, userId }) =>
        controller(async () => {
          const tables = await listDataTables(organizationId);
          const visibleIds = new Set(
            await listAccessibleResourceIds({
              organizationId,
              resourceType: "table",
              userId,
              resourceIds: tables.map((table) => table.id),
            }),
          );
          return Promise.all(
            tables
              .filter((table) => visibleIds.has(table.id))
              .map(async (table) => ({
                ...table,
                canEdit: await requireResourcePrivilege({
                  organizationId,
                  resourceType: "table",
                  resourceId: table.id,
                  userId,
                  required: "edit",
                }),
              })),
          );
        }),
    },
    {
      id: "createDataTable",
      method: "POST",
      path: "/organization/:organizationId",
      preGuards: [tablesEnabledGuard],
      bodySchema: v.object({
        name: nonEmptyName,
        icon: v.optional(v.nullable(v.string())),
      }),
      orgSources: fromOrg,
      permission: writePermission,
      core: ({ organizationId, body, userId }) =>
        controller(() =>
          createDataTable(
            organizationId,
            body as Parameters<typeof createDataTable>[1],
            userId,
          ),
        ),
    },
    {
      id: "listDashboards",
      method: "GET",
      path: "/organization/:organizationId/dashboards",
      preGuards: [tablesEnabledGuard, dashboardsGuard],
      orgSources: fromOrg,
      core: ({ organizationId }) =>
        controller(() => listDashboards(organizationId)),
    },
    {
      id: "createDashboard",
      method: "POST",
      path: "/organization/:organizationId/dashboards",
      preGuards: [tablesEnabledGuard, dashboardsGuard],
      bodySchema: v.object({ name: nonEmptyName }),
      orgSources: fromOrg,
      permission: writePermission,
      core: ({ organizationId, body }) =>
        controller(() =>
          createDashboard(
            organizationId,
            body as Parameters<typeof createDashboard>[1],
          ),
        ),
    },
    {
      id: "getDashboard",
      method: "GET",
      path: "/organization/:organizationId/dashboards/:dashboardId",
      preGuards: [tablesEnabledGuard, dashboardsGuard],
      orgSources: fromOrg,
      core: ({ organizationId, params }) =>
        controller(() =>
          getDashboard(organizationId, params.dashboardId ?? ""),
        ),
    },
    {
      id: "updateDashboard",
      method: "PUT",
      path: "/organization/:organizationId/dashboards/:dashboardId",
      preGuards: [tablesEnabledGuard, dashboardsGuard],
      bodySchema: v.object({
        name: v.optional(nonEmptyName),
        panels: v.optional(v.pipe(v.array(panelSchema), v.maxLength(100))),
      }),
      orgSources: fromOrg,
      permission: writePermission,
      core: ({ organizationId, params, body }) =>
        controller(() =>
          updateDashboard(
            organizationId,
            params.dashboardId ?? "",
            body as Parameters<typeof updateDashboard>[2],
          ),
        ),
    },
    {
      id: "deleteDashboard",
      method: "DELETE",
      path: "/organization/:organizationId/dashboards/:dashboardId",
      preGuards: [tablesEnabledGuard, dashboardsGuard],
      orgSources: fromOrg,
      permission: writePermission,
      core: ({ organizationId, params }) =>
        controller(() =>
          deleteDashboard(organizationId, params.dashboardId ?? ""),
        ),
    },
    {
      id: "listRowsForTask",
      method: "GET",
      path: "/organization/:organizationId/rows-for-ticket",
      preGuards: [tablesEnabledGuard],
      querySchema: v.object({ taskId: v.string() }),
      orgSources: organizationAccess.taskSources("taskId"),
      core: ({ params, query, userId }) =>
        controller(() =>
          listRowsForTask(
            params.organizationId ?? "",
            query.taskId as string,
            userId,
          ),
        ),
    },
    {
      id: "getDataTable",
      method: "GET",
      path: "/organization/:organizationId/:tableId",
      preGuards: [tablesEnabledGuard],
      querySchema: v.object({
        offset: v.optional(v.pipe(v.string(), v.transform(Number))),
      }),
      orgSources: fromOrg,
      core: tableCore("view", ({ organizationId, tableId, query, userId }) =>
        controller(() => {
          const offset = (query.offset as number | undefined) ?? 0;
          return getDataTable(
            organizationId,
            tableId,
            Number.isFinite(offset) && offset > 0 ? offset : 0,
            userId,
          );
        }),
      ),
    },
    {
      id: "updateDataTable",
      method: "PUT",
      path: "/organization/:organizationId/:tableId",
      preGuards: [tablesEnabledGuard],
      bodySchema: v.object({
        name: v.optional(nonEmptyName),
        icon: v.optional(v.nullable(v.string())),
      }),
      orgSources: fromOrg,
      core: tableCore("manage", ({ organizationId, tableId, body, userId }) =>
        controller(() =>
          updateDataTable(
            organizationId,
            tableId,
            body as Parameters<typeof updateDataTable>[2],
            userId,
          ),
        ),
      ),
    },
    {
      id: "softDeleteDataTable",
      method: "DELETE",
      path: "/organization/:organizationId/:tableId",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("manage", ({ organizationId, tableId, userId }) =>
        controller(() => softDeleteDataTable(organizationId, tableId, userId)),
      ),
    },
    {
      id: "publishForm",
      method: "PUT",
      path: "/organization/:organizationId/:tableId/form",
      preGuards: [tablesEnabledGuard],
      bodySchema: v.object({
        fields: v.pipe(
          v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(128))),
          v.minLength(1),
          v.maxLength(100),
        ),
      }),
      orgSources: fromOrg,
      core: tableCore("manage", ({ organizationId, tableId, body, userId }) =>
        controller(() =>
          publishForm(organizationId, tableId, body.fields as string[], userId),
        ),
      ),
    },
    {
      id: "revokeForm",
      method: "DELETE",
      path: "/organization/:organizationId/:tableId/form",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("manage", ({ organizationId, tableId, userId }) =>
        controller(() => revokeForm(organizationId, tableId, userId)),
      ),
    },
    {
      id: "purgeDataTable",
      method: "POST",
      path: "/organization/:organizationId/:tableId/purge",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("manage", ({ organizationId, tableId, userId }) =>
        controller(() => purgeDataTable(organizationId, tableId, userId)),
      ),
    },
    {
      id: "restoreDataTable",
      method: "POST",
      path: "/organization/:organizationId/:tableId/restore",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("manage", ({ organizationId, tableId, userId }) =>
        controller(() => restoreDataTable(organizationId, tableId, userId)),
      ),
    },
    {
      id: "listViews",
      method: "GET",
      path: "/organization/:organizationId/:tableId/views",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("view", ({ organizationId, tableId }) =>
        views.listViewsEffect(organizationId, tableId),
      ),
    },
    {
      id: "createView",
      method: "POST",
      path: "/organization/:organizationId/:tableId/views",
      preGuards: [tablesEnabledGuard],
      bodySchema: views.createViewSchema,
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, body }) =>
        views.createViewEffect(
          organizationId,
          tableId,
          body as v.InferOutput<typeof views.createViewSchema>,
        ),
      ),
    },
    {
      id: "updateView",
      method: "PUT",
      path: "/organization/:organizationId/:tableId/views/:viewId",
      preGuards: [tablesEnabledGuard],
      bodySchema: views.updateViewSchema,
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, params, body }) =>
        views.updateViewEffect(
          organizationId,
          tableId,
          params.viewId ?? "",
          body as v.InferOutput<typeof views.updateViewSchema>,
        ),
      ),
    },
    {
      id: "deleteView",
      method: "DELETE",
      path: "/organization/:organizationId/:tableId/views/:viewId",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, params }) =>
        views.deleteViewEffect(organizationId, tableId, params.viewId ?? ""),
      ),
    },
    {
      id: "queryTableRows",
      method: "POST",
      path: "/organization/:organizationId/:tableId/row-query",
      preGuards: [tablesEnabledGuard],
      bodySchema: rowQuerySchema,
      orgSources: fromOrg,
      core: tableCore("view", ({ organizationId, tableId, body, userId }) =>
        controller(() =>
          queryTableRows(
            organizationId,
            tableId,
            body as v.InferOutput<typeof rowQuerySchema>,
            false,
            userId,
          ),
        ),
      ),
    },
    {
      id: "importCsv",
      method: "POST",
      path: "/organization/:organizationId/:tableId/row-import",
      preGuards: [tablesEnabledGuard],
      bodySchema: csvImportSchema,
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, body, userId }) =>
        importCsvEffect(
          organizationId,
          tableId,
          body as v.InferOutput<typeof csvImportSchema>,
          userId,
        ),
      ),
    },
    {
      id: "exportTableRows",
      method: "POST",
      path: "/organization/:organizationId/:tableId/row-export",
      preGuards: [tablesEnabledGuard],
      bodySchema: rowQuerySchema,
      orgSources: fromOrg,
      // hono answers a raw CSV response with fixed headers, not JSON. The
      // handler body sits in the probe so an unexpected failure renders the
      // same JSON 500 as the hono face (runRoute would flatten it to text).
      probe: async (inputs) => {
        const { organizationId, params, userId } = inputs;
        const tableId = params.tableId ?? "";
        await assertTablePrivilege(organizationId, tableId, userId, "view");
        const body = await lateJson(rowQuerySchema)(inputs);
        const result = await queryTableRows(
          organizationId,
          tableId,
          body as v.InferOutput<typeof rowQuerySchema>,
          true,
          userId,
        );
        return new Response("csv" in result ? (result.csv ?? "") : "", {
          status: 200,
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="table.csv"',
          },
        });
      },
      core: ({ probeResult }) => Effect.succeed(probeResult),
    },
    {
      id: "queryDataTable",
      method: "POST",
      path: "/organization/:organizationId/:tableId/query",
      preGuards: [tablesEnabledGuard],
      bodySchema: querySpecSchema,
      orgSources: fromOrg,
      core: tableCore("view", ({ organizationId, tableId, body }) =>
        controller(() => {
          const spec = body as v.InferOutput<typeof querySpecSchema>;
          return queryDataTable(organizationId, tableId, {
            ...spec,
            limit: spec.limit ?? 200,
          });
        }),
      ),
    },
    {
      id: "addFieldToTable",
      method: "POST",
      path: "/organization/:organizationId/:tableId/fields",
      preGuards: [tablesEnabledGuard],
      bodySchema: v.object({
        name: nonEmptyName,
        type: v.picklist([...FIELD_TYPES]),
        options: v.optional(v.unknown()),
        position: v.optional(v.number()),
      }),
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, body, userId }) =>
        controller(() =>
          addFieldToTable(
            organizationId,
            tableId,
            body as Parameters<typeof addFieldToTable>[2],
            userId,
          ),
        ),
      ),
    },
    {
      id: "updateTableField",
      method: "PUT",
      path: "/organization/:organizationId/:tableId/fields/:fieldId",
      preGuards: [tablesEnabledGuard],
      bodySchema: v.object({
        name: v.optional(nonEmptyName),
        options: v.optional(v.unknown()),
        type: v.optional(v.picklist([...FIELD_TYPES])),
      }),
      orgSources: fromOrg,
      core: tableCore(
        "edit",
        ({ organizationId, tableId, params, body, userId }) =>
          controller(() =>
            updateTableField(
              organizationId,
              tableId,
              params.fieldId ?? "",
              body as Parameters<typeof updateTableField>[3],
              userId,
            ),
          ),
      ),
    },
    {
      id: "deleteTableField",
      method: "DELETE",
      path: "/organization/:organizationId/:tableId/fields/:fieldId",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, params, userId }) =>
        controller(() =>
          deleteTableField(
            organizationId,
            tableId,
            params.fieldId ?? "",
            userId,
          ),
        ),
      ),
    },
    {
      id: "listTableActivity",
      method: "GET",
      path: "/organization/:organizationId/:tableId/activity",
      preGuards: [tablesEnabledGuard],
      querySchema: v.object({
        rowId: v.optional(v.pipe(v.string(), v.minLength(1))),
        offset: v.optional(
          v.pipe(
            v.string(),
            v.regex(/^\d+$/),
            v.transform(Number),
            v.integer(),
            v.minValue(0),
            v.maxValue(Number.MAX_SAFE_INTEGER),
          ),
        ),
        limit: v.optional(
          v.pipe(
            v.string(),
            v.regex(/^\d+$/),
            v.transform(Number),
            v.integer(),
            v.minValue(1),
            v.maxValue(100),
          ),
        ),
      }),
      orgSources: fromOrg,
      core: tableCore("view", ({ organizationId, tableId, query, userId }) =>
        controller(() =>
          listTableActivity(
            organizationId,
            tableId,
            query.rowId as string | undefined,
            (query.offset as number | undefined) ?? 0,
            (query.limit as number | undefined) ?? 100,
            undefined,
            userId,
          ),
        ),
      ),
    },
    {
      id: "exportTableHistory",
      method: "GET",
      path: "/organization/:organizationId/:tableId/history-export",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("view", ({ organizationId, tableId }) =>
        controller(() => exportTableHistory(organizationId, tableId)),
      ),
    },
    {
      id: "addTableComment",
      method: "POST",
      path: "/organization/:organizationId/:tableId/comments",
      preGuards: [tablesEnabledGuard],
      bodySchema: v.object({
        content: v.pipe(
          v.string(),
          v.trim(),
          v.minLength(1),
          v.maxLength(20000),
        ),
        rowId: v.optional(v.pipe(v.string(), v.minLength(1))),
      }),
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, body, userId }) =>
        controller(() =>
          addTableComment(
            organizationId,
            tableId,
            body.content as string,
            body.rowId as string | undefined,
            userId,
          ),
        ),
      ),
    },
    {
      id: "revertTableActivity",
      method: "POST",
      path: "/organization/:organizationId/:tableId/activity/:activityId/revert",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, params, userId }) =>
        controller(() =>
          revertTableActivity(
            organizationId,
            tableId,
            params.activityId ?? "",
            userId,
          ),
        ),
      ),
    },
    {
      id: "addTableRow",
      method: "POST",
      path: "/organization/:organizationId/:tableId/rows",
      preGuards: [tablesEnabledGuard],
      bodySchema: v.object({
        values: v.optional(v.record(v.string(), v.unknown())),
      }),
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, body, userId }) =>
        controller(() =>
          addTableRow(
            organizationId,
            tableId,
            body.values as Record<string, unknown> | undefined,
            userId,
          ),
        ),
      ),
    },
    {
      id: "deleteTableRow",
      method: "DELETE",
      path: "/organization/:organizationId/:tableId/rows/:rowId",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, params, userId }) =>
        controller(async () => {
          await deleteTableRow(
            organizationId,
            tableId,
            params.rowId ?? "",
            userId,
          );
          return { success: true };
        }),
      ),
    },
    {
      id: "updateTableCell",
      method: "PUT",
      path: "/organization/:organizationId/:tableId/rows/:rowId/cells/:fieldId",
      preGuards: [tablesEnabledGuard],
      bodySchema: v.object({
        value: v.unknown(),
        ifVersion: v.optional(v.string()),
      }),
      orgSources: fromOrg,
      core: tableCore(
        "edit",
        ({ organizationId, tableId, params, body, userId }) =>
          controller(() =>
            updateTableCell(
              organizationId,
              tableId,
              params.rowId ?? "",
              params.fieldId ?? "",
              body.value,
              userId,
              body.ifVersion as string | undefined,
            ),
          ),
      ),
    },
    {
      id: "getLinkedRow",
      method: "GET",
      path: "/organization/:organizationId/:tableId/rows/:rowId",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("view", ({ organizationId, tableId, params, userId }) =>
        controller(() =>
          links.getLinkedRow(
            organizationId,
            tableId,
            params.rowId ?? "",
            userId,
          ),
        ),
      ),
    },
    {
      id: "getLinkOptions",
      method: "GET",
      path: "/organization/:organizationId/:tableId/fields/:fieldId/link-options",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      // hono validates this query only after the table privilege check; the
      // probe runs privilege -> validation -> handler at that same position.
      probe: async (inputs) => {
        const { organizationId, params, userId } = inputs;
        const tableId = params.tableId ?? "";
        await assertTablePrivilege(organizationId, tableId, userId, "view");
        const parsed = await lateQuery(linkOptionsQuery)(inputs);
        const query = parsed as LinkOptionsQuery;
        return links.getLinkOptions(
          organizationId,
          tableId,
          params.fieldId ?? "",
          userId,
          query.q,
          query.cursor,
        );
      },
      core: ({ probeResult }) => Effect.succeed(probeResult),
    },
    {
      id: "getRowLinks",
      method: "GET",
      path: "/organization/:organizationId/:tableId/rows/:rowId/links/:fieldId",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      probe: async (inputs) => {
        const { organizationId, params, userId } = inputs;
        const tableId = params.tableId ?? "";
        await assertTablePrivilege(organizationId, tableId, userId, "view");
        const parsed = await lateQuery(rowLinksQuery)(inputs);
        const query = parsed as RowLinksQuery;
        return links.getRowLinks(
          organizationId,
          tableId,
          params.rowId ?? "",
          params.fieldId ?? "",
          userId,
          query.cursor,
        );
      },
      core: ({ probeResult }) => Effect.succeed(probeResult),
    },
    {
      id: "mutateLinks",
      method: "POST",
      path: "/organization/:organizationId/:tableId/rows/:rowId/links/:fieldId",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      probe: async (inputs) => {
        const { organizationId, params, userId } = inputs;
        const tableId = params.tableId ?? "";
        await assertTablePrivilege(organizationId, tableId, userId, "edit");
        const parsed = await lateJson(linkMutationSchema)(inputs);
        const body = parsed as LinkMutation;
        return links.mutateLinks(
          organizationId,
          tableId,
          params.rowId ?? "",
          params.fieldId ?? "",
          body,
          userId,
        );
      },
      core: ({ probeResult }) => Effect.succeed(probeResult),
    },
    {
      id: "createLinkedRow",
      method: "POST",
      path: "/organization/:organizationId/:tableId/rows/:rowId/links/:fieldId/new-row",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      probe: async (inputs) => {
        const { organizationId, params, userId } = inputs;
        const tableId = params.tableId ?? "";
        await assertTablePrivilege(organizationId, tableId, userId, "edit");
        const parsed = await lateJson(linkedRowSchema)(inputs);
        const body = parsed as LinkedRow;
        return links.createLinkedRow(
          organizationId,
          tableId,
          params.rowId ?? "",
          params.fieldId ?? "",
          body.values,
          userId,
          body.ifVersion,
        );
      },
      core: ({ probeResult }) => Effect.succeed(probeResult),
    },
    {
      id: "restoreTableRow",
      method: "POST",
      path: "/organization/:organizationId/:tableId/rows/:rowId/restore",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, params, userId }) =>
        controller(() =>
          links.rowLifecycle(
            organizationId,
            tableId,
            params.rowId ?? "",
            userId,
            false,
          ),
        ),
      ),
    },
    {
      id: "purgeTableRow",
      method: "POST",
      path: "/organization/:organizationId/:tableId/rows/:rowId/purge",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, params, userId }) =>
        controller(() =>
          links.rowLifecycle(
            organizationId,
            tableId,
            params.rowId ?? "",
            userId,
            true,
          ),
        ),
      ),
    },
    {
      id: "restoreTableField",
      method: "POST",
      path: "/organization/:organizationId/:tableId/fields/:fieldId/restore",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("edit", ({ organizationId, tableId, params, userId }) =>
        controller(() =>
          links.pairLifecycle(
            organizationId,
            tableId,
            params.fieldId ?? "",
            userId,
            false,
          ),
        ),
      ),
    },
    {
      id: "purgeTableField",
      method: "POST",
      path: "/organization/:organizationId/:tableId/fields/:fieldId/purge",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("manage", ({ organizationId, tableId, params, userId }) =>
        controller(() =>
          links.pairLifecycle(
            organizationId,
            tableId,
            params.fieldId ?? "",
            userId,
            true,
          ),
        ),
      ),
    },
    {
      id: "listTicketOptions",
      method: "GET",
      path: "/organization/:organizationId/:tableId/fields/:fieldId/tickets",
      preGuards: [tablesEnabledGuard],
      querySchema: v.object({
        q: v.optional(v.string()),
        boards: v.optional(v.pipe(v.string(), v.maxLength(10000))),
      }),
      orgSources: fromOrg,
      core: tableCore(
        "view",
        ({ organizationId, tableId, params, query, userId }) =>
          controller(() =>
            listTicketOptions(
              organizationId,
              tableId,
              params.fieldId ?? "",
              userId,
              query.q as string | undefined,
              (query.boards as string | undefined)?.split(",").filter(Boolean),
            ),
          ),
      ),
    },
    {
      id: "getRowTickets",
      method: "GET",
      path: "/organization/:organizationId/:tableId/rows/:rowId/tickets",
      preGuards: [tablesEnabledGuard],
      orgSources: fromOrg,
      core: tableCore("view", ({ organizationId, tableId, params }) =>
        controller(() =>
          getRowTickets(organizationId, tableId, params.rowId ?? ""),
        ),
      ),
    },
    {
      id: "linkRowToTask",
      method: "POST",
      path: "/organization/:organizationId/:tableId/rows/:rowId/tickets",
      preGuards: [tablesEnabledGuard],
      querySchema: v.object({ taskId: v.string() }),
      orgSources: fromOrg,
      core: tableCore(
        "edit",
        ({ organizationId, tableId, params, query, userId }) =>
          controller(() =>
            linkRowToTask(
              organizationId,
              tableId,
              params.rowId ?? "",
              query.taskId as string,
              userId,
            ),
          ),
      ),
    },
    {
      id: "unlinkRowTask",
      method: "DELETE",
      path: "/organization/:organizationId/:tableId/rows/:rowId/tickets",
      preGuards: [tablesEnabledGuard],
      querySchema: v.object({ taskId: v.string() }),
      orgSources: fromOrg,
      core: tableCore(
        "edit",
        ({ organizationId, tableId, params, query, userId }) =>
          controller(() =>
            unlinkRowTask(
              organizationId,
              tableId,
              params.rowId ?? "",
              query.taskId as string,
              userId,
            ),
          ),
      ),
    },
  ],
};
