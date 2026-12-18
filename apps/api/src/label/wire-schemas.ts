import * as v from "valibot";

/**
 * The label group's request schemas, shared verbatim by the Hono face
 * (src/label/index.ts) and the Effect HttpApi face (src/effect/http/).
 * Single source keeps both faces wire-identical on validation.
 */
export const taskIdParamSchema = v.object({ taskId: v.string() });
export const organizationIdParamSchema = v.object({
  organizationId: v.string(),
});
export const idParamSchema = v.object({ id: v.string() });

export const createLabelBodySchema = v.object({
  name: v.string(),
  color: v.string(),
  organizationId: v.string(),
  taskId: v.optional(v.string()),
});

export const updateLabelBodySchema = v.object({
  name: v.string(),
  color: v.string(),
});

export const attachTaskBodySchema = v.object({ taskId: v.string() });
