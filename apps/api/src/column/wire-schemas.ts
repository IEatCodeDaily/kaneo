import * as v from "valibot";
import { STATUS_TYPES } from "../task/status-taxonomy";

/**
 * The column group's request schemas, shared verbatim by the Hono face
 * (src/column/index.ts) and the Effect HttpApi face (src/effect/http/).
 * Single source keeps both faces wire-identical on validation.
 */
export const boardIdParamSchema = v.object({ boardId: v.string() });
export const idParamSchema = v.object({ id: v.string() });

export const createColumnBodySchema = v.object({
  name: v.string(),
  icon: v.optional(v.string()),
  color: v.optional(v.string()),
  // Required unless the name slugs to a seeded status (e.g. "Done").
  statusType: v.optional(v.picklist(STATUS_TYPES)),
  showOnBoard: v.optional(v.boolean()),
});

export const updateColumnBodySchema = v.object({
  name: v.optional(v.string()),
  icon: v.optional(v.nullable(v.string())),
  color: v.optional(v.nullable(v.string())),
  statusType: v.optional(v.picklist(STATUS_TYPES)),
  showOnBoard: v.optional(v.boolean()),
});

export const reorderColumnsBodySchema = v.object({
  columns: v.array(
    v.object({
      id: v.string(),
      position: v.number(),
    }),
  ),
});
