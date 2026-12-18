import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import { createColumnEffect } from "./controllers/create-column";
import { deleteColumnEffect } from "./controllers/delete-column";
import { getColumnsEffect } from "./controllers/get-columns";
import { reorderColumnsEffect } from "./controllers/reorder-columns";
import { updateColumnEffect } from "./controllers/update-column";
import {
  boardIdParamSchema,
  createColumnBodySchema,
  idParamSchema,
  reorderColumnsBodySchema,
  updateColumnBodySchema,
} from "./wire-schemas";

const column = new Hono<{
  Variables: {
    userId: string;
  };
}>()
  .get(
    "/:boardId",
    describeRoute({
      operationId: "getColumns",
      tags: ["Columns"],
      description: "Get all columns for a board",
      responses: {
        200: {
          description: "List of columns ordered by position",
          content: {
            "application/json": { schema: resolver(v.any()) },
          },
        },
      },
    }),
    validator("param", boardIdParamSchema),
    organizationAccess.fromBoard("boardId"),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const columns = await runRoute(getColumnsEffect(boardId));
      return c.json(columns);
    },
  )
  .post(
    "/:boardId",
    describeRoute({
      operationId: "createColumn",
      tags: ["Columns"],
      description: "Create a new column in a board",
      responses: {
        200: {
          description: "Column created successfully",
          content: {
            "application/json": { schema: resolver(v.any()) },
          },
        },
      },
    }),
    validator("param", boardIdParamSchema),
    validator("json", createColumnBodySchema),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ board: ["update"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const { name, icon, color, statusType, showOnBoard } =
        c.req.valid("json");
      const result = await runRoute(
        createColumnEffect({
          boardId,
          name,
          icon,
          color,
          statusType,
          showOnBoard,
        }),
      );
      return c.json(result);
    },
  )
  .put(
    "/reorder/:boardId",
    describeRoute({
      operationId: "reorderColumns",
      tags: ["Columns"],
      description: "Reorder columns in a board",
      responses: {
        200: {
          description: "Columns reordered successfully",
          content: {
            "application/json": { schema: resolver(v.any()) },
          },
        },
      },
    }),
    validator("param", boardIdParamSchema),
    validator("json", reorderColumnsBodySchema),
    organizationAccess.fromBoard("boardId"),
    requireOrganizationPermission({ board: ["update"] }),
    async (c) => {
      const { boardId } = c.req.valid("param");
      const { columns } = c.req.valid("json");
      const result = await runRoute(reorderColumnsEffect(boardId, columns));
      return c.json(result);
    },
  )
  .put(
    "/:id",
    describeRoute({
      operationId: "updateColumn",
      tags: ["Columns"],
      description: "Update a column",
      responses: {
        200: {
          description: "Column updated successfully",
          content: {
            "application/json": { schema: resolver(v.any()) },
          },
        },
      },
    }),
    validator("param", idParamSchema),
    validator("json", updateColumnBodySchema),
    organizationAccess.fromColumn("id"),
    requireOrganizationPermission({ board: ["update"] }),
    async (c) => {
      const { id } = c.req.valid("param");
      const data = c.req.valid("json");
      const result = await runRoute(updateColumnEffect(id, data));
      return c.json(result);
    },
  )
  .delete(
    "/:id",
    describeRoute({
      operationId: "deleteColumn",
      tags: ["Columns"],
      description: "Delete a column",
      responses: {
        200: {
          description: "Column deleted successfully",
          content: {
            "application/json": { schema: resolver(v.any()) },
          },
        },
      },
    }),
    validator("param", idParamSchema),
    organizationAccess.fromColumn("id"),
    requireOrganizationPermission({ board: ["update"] }),
    async (c) => {
      const { id } = c.req.valid("param");
      const result = await runRoute(deleteColumnEffect(id));
      return c.json(result);
    },
  );

export default column;
