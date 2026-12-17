import { and, asc, eq, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { HTTPException } from "hono/http-exception";
import * as v from "valibot";
import type db from "../database";
import {
  dataTableFieldTable,
  dataTableTable,
  dataTableViewTable,
} from "../database/schema";
import { Database } from "../database/service";

type DataTableTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Filters deliberately have no view-owned schema: the row-query boundary owns
// their interpretation. Round-trip any JSON shape, including nested groups.
const jsonDocument = v.pipe(
  v.unknown(),
  v.check((value) => {
    try {
      const text = JSON.stringify(value);
      return (
        text !== undefined &&
        Buffer.byteLength(text, "utf8") <= 65536 &&
        JSON.stringify(JSON.parse(text)) === text
      );
    } catch {
      return false;
    }
  }, "Expected a JSON document of at most 64 KiB"),
);
const ids = v.pipe(
  v.array(v.pipe(v.string(), v.maxLength(128))),
  v.maxLength(1000),
);
export const viewConfigSchema = v.strictObject({
  filters: jsonDocument,
  sort: v.nullable(
    v.union([
      v.object({ fieldId: v.string(), dir: v.picklist(["asc", "desc"]) }),
      v.pipe(
        v.array(
          v.object({ fieldId: v.string(), dir: v.picklist(["asc", "desc"]) }),
        ),
        v.maxLength(5),
      ),
    ]),
  ),
  groupFieldId: v.nullable(v.string()),
  hiddenFields: ids,
  fieldOrder: ids,
  columnWidths: v.record(
    v.string(),
    v.pipe(v.number(), v.integer(), v.minValue(80), v.maxValue(800)),
  ),
  rowHeight: v.picklist(["compact", "comfortable", "tall", "extra"]),
  frozenColumns: v.pipe(
    v.number(),
    v.integer(),
    v.minValue(0),
    v.maxValue(1000),
  ),
  summaries: v.record(
    v.string(),
    v.picklist([
      "none",
      "sum",
      "avg",
      "min",
      "max",
      "filled",
      "empty",
      "checked",
      "earliest",
      "latest",
      "unique",
      "filledPct",
      "emptyPct",
    ]),
  ),
  showSystemFields: v.boolean(),
});
export type ViewConfig = v.InferOutput<typeof viewConfigSchema>;
export const viewNameSchema = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1),
  v.maxLength(100),
);
export const createViewSchema = v.strictObject({
  name: viewNameSchema,
  config: v.optional(viewConfigSchema),
  duplicateFrom: v.optional(v.string()),
});
export const updateViewSchema = v.strictObject({
  name: v.optional(viewNameSchema),
  config: v.optional(viewConfigSchema),
  // Compare-and-set makes carry-over one-time even across concurrent browsers.
  initializeOnly: v.optional(v.boolean()),
});
const emptyConfig: ViewConfig = {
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
const missing = () =>
  new HTTPException(404, { message: "Table view not found" });
const scope = (organizationId: string, tableId: string) =>
  and(
    eq(dataTableViewTable.organizationId, organizationId),
    eq(dataTableViewTable.tableId, tableId),
  );

// Lock the parent, not the view: concurrent deletes/duplicates serialize on the
// same table, including requests that name different views.
async function lockedTable(
  tx: DataTableTx,
  organizationId: string,
  tableId: string,
) {
  const [table] = await tx
    .select()
    .from(dataTableTable)
    .where(
      and(
        eq(dataTableTable.id, tableId),
        eq(dataTableTable.organizationId, organizationId),
      ),
    )
    .for("update");
  if (!table) throw missing();
  if (table.deletedAt)
    throw new HTTPException(400, {
      message: "Restore the table before editing views",
    });
}
async function validateFields(
  tx: DataTableTx,
  tableId: string,
  config: ViewConfig,
) {
  const fields = await tx
    .select({ id: dataTableFieldTable.id })
    .from(dataTableFieldTable)
    .where(
      and(
        eq(dataTableFieldTable.tableId, tableId),
        isNull(dataTableFieldTable.deletedAt),
      ),
    );
  const allowed = new Set([
    ...fields.map((f) => f.id),
    "__row_id",
    "__created_at",
    "__updated_at",
    "__created_by",
    "__updated_by",
  ]);
  const refs = [
    ...config.hiddenFields,
    ...config.fieldOrder,
    ...Object.keys(config.columnWidths),
    ...Object.keys(config.summaries),
    ...(Array.isArray(config.sort)
      ? config.sort.map((rule) => rule.fieldId)
      : config.sort
        ? [config.sort.fieldId]
        : []),
    ...(config.groupFieldId ? [config.groupFieldId] : []),
  ];
  if (refs.some((id) => !allowed.has(id)))
    throw new HTTPException(400, {
      message: "View fields must belong to this table",
    });
  const duplicated = (list: string[]) => new Set(list).size !== list.length;
  const sortIds = Array.isArray(config.sort)
    ? config.sort.map((rule) => rule.fieldId)
    : config.sort
      ? [config.sort.fieldId]
      : [];
  if (
    duplicated(config.fieldOrder) ||
    duplicated(config.hiddenFields) ||
    duplicated(sortIds)
  )
    throw new HTTPException(400, {
      message: "View field references must be unique",
    });
  if (Buffer.byteLength(JSON.stringify(config), "utf8") > 131072)
    throw new HTTPException(400, {
      message: "View configuration exceeds 128 KiB",
    });
}

/**
 * Typed-errors must never throw through the drizzle transaction (README
 * pattern 3): the guard HTTPExceptions are captured inside the tx callback as
 * a flag and rethrown outside, so the failure face stays byte-identical while
 * the transaction keeps its rollback semantics.
 */
type TxOutcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

function captureViewGuards<T>(tx: Promise<T>): Promise<TxOutcome<T>> {
  return tx.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => {
      if (error instanceof HTTPException) return { ok: false, error };
      throw error;
    },
  );
}

export const listViewsEffect = Effect.fn("dataTable.listViews")(function* (
  organizationId: string,
  tableId: string,
) {
  const database = yield* Database;
  const [table] = yield* database.query((db) =>
    db
      .select({ id: dataTableTable.id })
      .from(dataTableTable)
      .where(
        and(
          eq(dataTableTable.id, tableId),
          eq(dataTableTable.organizationId, organizationId),
        ),
      ),
  );
  // Generator-body guard (README pattern 4, E4-fix amendment): fail the typed
  // channel instead of dying as a defect — same 404 face via the bridge.
  if (!table) return yield* Effect.fail(missing());
  return yield* database.query((db) =>
    db
      .select()
      .from(dataTableViewTable)
      .where(scope(organizationId, tableId))
      .orderBy(asc(dataTableViewTable.createdAt), asc(dataTableViewTable.id)),
  );
});

export const createViewEffect = Effect.fn("dataTable.createView")(function* (
  organizationId: string,
  tableId: string,
  input: v.InferOutput<typeof createViewSchema>,
) {
  const database = yield* Database;
  const result = yield* database.query((db) =>
    captureViewGuards(
      db.transaction(async (tx) => {
        await lockedTable(tx, organizationId, tableId);
        let config = input.config ?? emptyConfig;
        if (input.duplicateFrom) {
          const [source] = await tx
            .select()
            .from(dataTableViewTable)
            .where(
              and(
                scope(organizationId, tableId),
                eq(dataTableViewTable.id, input.duplicateFrom),
              ),
            );
          if (!source) throw missing();
          config = source.config ?? emptyConfig;
        }
        await validateFields(tx, tableId, config);
        const [created] = await tx
          .insert(dataTableViewTable)
          .values({
            organizationId,
            tableId,
            name: input.name,
            config,
            isDefault: false,
          })
          .returning();
        return created;
      }),
    ),
  );
  if (!result.ok) throw result.error;
  return result.value;
});

export const updateViewEffect = Effect.fn("dataTable.updateView")(function* (
  organizationId: string,
  tableId: string,
  viewId: string,
  input: v.InferOutput<typeof updateViewSchema>,
) {
  const database = yield* Database;
  const result = yield* database.query((db) =>
    captureViewGuards(
      db.transaction(async (tx) => {
        await lockedTable(tx, organizationId, tableId);
        const where = and(
          scope(organizationId, tableId),
          eq(dataTableViewTable.id, viewId),
        );
        const [current] = await tx
          .select()
          .from(dataTableViewTable)
          .where(where);
        if (!current) throw missing();
        if (input.initializeOnly && current.config !== null) return current;
        if (input.config) await validateFields(tx, tableId, input.config);
        const [updated] = await tx
          .update(dataTableViewTable)
          .set({
            name: input.name ?? current.name,
            config: input.config ?? current.config,
            updatedAt: new Date(),
          })
          .where(where)
          .returning();
        return updated;
      }),
    ),
  );
  if (!result.ok) throw result.error;
  return result.value;
});

export const deleteViewEffect = Effect.fn("dataTable.deleteView")(function* (
  organizationId: string,
  tableId: string,
  viewId: string,
) {
  const database = yield* Database;
  const result = yield* database.query((db) =>
    captureViewGuards(
      db.transaction(async (tx) => {
        await lockedTable(tx, organizationId, tableId);
        const views = await tx
          .select()
          .from(dataTableViewTable)
          .where(scope(organizationId, tableId))
          .orderBy(
            asc(dataTableViewTable.createdAt),
            asc(dataTableViewTable.id),
          );
        const target = views.find((view) => view.id === viewId);
        if (!target) throw missing();
        if (views.length === 1)
          throw new HTTPException(400, {
            message: "Cannot delete the last view",
          });
        await tx
          .delete(dataTableViewTable)
          .where(
            and(
              scope(organizationId, tableId),
              eq(dataTableViewTable.id, viewId),
            ),
          );
        if (target.isDefault) {
          const next = views.find((view) => view.id !== viewId);
          if (next)
            await tx
              .update(dataTableViewTable)
              .set({ isDefault: true })
              .where(eq(dataTableViewTable.id, next.id));
        }
        return { success: true };
      }),
    ),
  );
  if (!result.ok) throw result.error;
  return result.value;
});

function pruneConfig(config: ViewConfig, dead: Set<string>): ViewConfig {
  const next: ViewConfig = { ...config };
  next.fieldOrder = config.fieldOrder.filter((id) => !dead.has(id));
  next.hiddenFields = config.hiddenFields.filter((id) => !dead.has(id));
  next.columnWidths = Object.fromEntries(
    Object.entries(config.columnWidths).filter(([id]) => !dead.has(id)),
  );
  next.summaries = Object.fromEntries(
    Object.entries(config.summaries).filter(([id]) => !dead.has(id)),
  );
  next.sort =
    config.sort === null
      ? null
      : Array.isArray(config.sort)
        ? config.sort.filter((rule) => !dead.has(rule.fieldId))
        : dead.has(config.sort.fieldId)
          ? null
          : config.sort;
  if (config.groupFieldId && dead.has(config.groupFieldId))
    next.groupFieldId = null;
  return next;
}

// Field deletes must strip every saved reference in the same transaction,
// or the next autosave of any untouched view fails view-field validation.
export async function pruneViewsForDeletedFields(
  tx: DataTableTx,
  tableId: string,
  fieldIds: string[],
) {
  if (fieldIds.length === 0) return;
  const views = await tx
    .select()
    .from(dataTableViewTable)
    .where(eq(dataTableViewTable.tableId, tableId));
  const dead = new Set(fieldIds);
  for (const view of views) {
    if (!view.config) continue;
    const next = pruneConfig(view.config, dead);
    if (JSON.stringify(next) === JSON.stringify(view.config)) continue;
    await tx
      .update(dataTableViewTable)
      .set({ config: next })
      .where(eq(dataTableViewTable.id, view.id));
  }
}
