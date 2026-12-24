import * as v from "valibot";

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

/**
 * One panel of a dashboard config. Exported so the AI dashboard generator
 * validates LLM output against the exact schema the dashboard routes accept.
 */
export const panelSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  title: v.pipe(v.string(), v.minLength(1)),
  type: v.picklist(["stat", "bar", "line", "area", "pie", "table"]),
  span: v.picklist([6, 8, 9, 12, 15, 16, 24]),
  query: v.object({
    tableId: v.string(),
    metric: metricSchema,
    groupBy: v.optional(groupBySchema),
    filters: v.optional(v.pipe(v.array(filterSchema), v.maxLength(50))),
    limit: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(500)),
    ),
  }),
});
