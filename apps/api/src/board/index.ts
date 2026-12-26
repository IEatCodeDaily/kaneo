import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { renameBoardKey } from "../identity/rename-identity";
import { boardSchema } from "../schemas";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import { archiveBoardEffect } from "./controllers/archive-board";
import { createBoardEffect } from "./controllers/create-board";
import { deleteBoardEffect } from "./controllers/delete-board";
import { getBoardEffect } from "./controllers/get-board";
import { getBoardsEffect } from "./controllers/get-boards";
import { unarchiveBoardEffect } from "./controllers/unarchive-board";
import { updateBoardEffect } from "./controllers/update-board";

const board = new Hono<{
  Variables: {
    userId: string;
    organizationId: string;
  };
}>()
  .get(
    "/",
    describeRoute({
      operationId: "listBoards",
      tags: ["Boards"],
      description: "Get all boards in a organization",
      responses: {
        200: {
          description: "List of boards with statistics",
          content: {
            "application/json": { schema: resolver(v.array(boardSchema)) },
          },
        },
      },
    }),
    validator(
      "query",
      v.object({
        organizationId: v.string(),
        includeArchived: v.optional(v.string()),
        teamId: v.optional(v.string()),
      }),
    ),
    organizationAccess.fromQuery(),
    async (c) => {
      const organizationId = c.get("organizationId");
      const userId = c.get("userId");
      const { includeArchived, teamId } = c.req.valid("query");
      const boards = await runRoute(
        getBoardsEffect(
          organizationId,
          userId,
          includeArchived === "true",
          teamId,
        ),
      );
      return c.json(boards);
    },
  )
  .post(
    "/",
    describeRoute({
      operationId: "createBoard",
      tags: ["Boards"],
      description: "Create a new board in a organization",
      responses: {
        200: {
          description: "Board created successfully",
          content: {
            "application/json": { schema: resolver(boardSchema) },
          },
        },
      },
    }),
    validator(
      "json",
      v.object({
        name: v.string(),
        organizationId: v.string(),
        icon: v.string(),
        slug: v.string(),
      }),
    ),
    organizationAccess.fromBody(),
    requireOrganizationPermission({ board: ["create"] }),
    async (c) => {
      const { name, icon, slug } = c.req.valid("json");
      const organizationId = c.get("organizationId");
      const newBoard = await runRoute(
        createBoardEffect(organizationId, name, icon, slug, c.get("userId")),
      );
      return c.json(newBoard);
    },
  )
  .put(
    "/:id/key",
    validator("param", v.object({ id: v.string() })),
    validator("json", v.object({ key: v.string() })),
    organizationAccess.fromBoard(),
    requireOrganizationPermission({ board: ["update"] }),
    async (c) =>
      c.json(
        await renameBoardKey(
          c.req.valid("param").id,
          c.get("organizationId"),
          c.req.valid("json").key,
        ),
      ),
  )
  .get(
    "/:id",
    describeRoute({
      operationId: "getBoard",
      tags: ["Boards"],
      description: "Get a specific board by ID",
      responses: {
        200: {
          description: "Board details",
          content: {
            "application/json": { schema: resolver(boardSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ id: v.string() })),
    organizationAccess.fromBoard(),
    async (c) => {
      const { id } = c.req.valid("param");
      const organizationId = c.get("organizationId");
      const boardData = await runRoute(getBoardEffect(id, organizationId));
      return c.json(boardData);
    },
  )
  .put(
    "/:id",
    describeRoute({
      operationId: "updateBoard",
      tags: ["Boards"],
      description: "Update an existing board",
      responses: {
        200: {
          description: "Board updated successfully",
          content: {
            "application/json": { schema: resolver(boardSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ id: v.string() })),
    validator(
      "json",
      v.object({
        name: v.string(),
        icon: v.string(),
        slug: v.string(),
        description: v.string(),
        isPublic: v.boolean(),
        // #95: nesting depth is a per-board setting. Clamp in valibot so the
        // API rejects out-of-range values before the DB CHECK constraint does.
        subtaskDepthLimit: v.optional(
          v.pipe(
            v.number(),
            v.integer(),
            v.minValue(1, "subtaskDepthLimit must be between 1 and 4"),
            v.maxValue(4, "subtaskDepthLimit must be between 1 and 4"),
          ),
        ),
        defaultAssigneeId: v.optional(v.union([v.string(), v.null()])),
        defaultAssigneeTeamId: v.optional(v.union([v.string(), v.null()])),
        ownerId: v.optional(v.union([v.string(), v.null()])),
        ownerTeamId: v.optional(v.union([v.string(), v.null()])),
      }),
    ),
    organizationAccess.fromBoard(),
    requireOrganizationPermission({ board: ["update"] }),
    async (c) => {
      const { id } = c.req.valid("param");
      const {
        name,
        icon,
        slug,
        description,
        isPublic,
        subtaskDepthLimit,
        defaultAssigneeId,
        defaultAssigneeTeamId,
        ownerId,
        ownerTeamId,
      } = c.req.valid("json");
      const organizationId = c.get("organizationId");
      const updatedBoard = await runRoute(
        updateBoardEffect(
          id,
          name,
          icon,
          slug,
          description,
          isPublic,
          organizationId,
          subtaskDepthLimit,
          defaultAssigneeId,
          defaultAssigneeTeamId,
          ownerId,
          ownerTeamId,
        ),
      );
      return c.json(updatedBoard);
    },
  )
  .delete(
    "/:id",
    describeRoute({
      operationId: "deleteBoard",
      tags: ["Boards"],
      description: "Delete a board by ID",
      responses: {
        200: {
          description: "Board deleted successfully",
          content: {
            "application/json": { schema: resolver(boardSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ id: v.string() })),
    organizationAccess.fromBoard(),
    requireOrganizationPermission({ board: ["delete"] }),
    async (c) => {
      const { id } = c.req.valid("param");
      const organizationId = c.get("organizationId");
      const deletedBoard = await runRoute(
        deleteBoardEffect(id, organizationId),
      );
      return c.json(deletedBoard);
    },
  )
  .put(
    "/:id/archive",
    describeRoute({
      operationId: "archiveBoard",
      tags: ["Boards"],
      description: "Archive a board by ID",
      responses: {
        200: {
          description: "Board archived successfully",
          content: {
            "application/json": { schema: resolver(boardSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ id: v.string() })),
    organizationAccess.fromBoard(),
    requireOrganizationPermission({ board: ["update"] }),
    async (c) => {
      const { id } = c.req.valid("param");
      const organizationId = c.get("organizationId");
      const archivedBoard = await runRoute(
        archiveBoardEffect(id, organizationId),
      );
      return c.json(archivedBoard);
    },
  )
  .put(
    "/:id/unarchive",
    describeRoute({
      operationId: "unarchiveBoard",
      tags: ["Boards"],
      description: "Unarchive a board by ID",
      responses: {
        200: {
          description: "Board unarchived successfully",
          content: {
            "application/json": { schema: resolver(boardSchema) },
          },
        },
      },
    }),
    validator("param", v.object({ id: v.string() })),
    organizationAccess.fromBoard(),
    requireOrganizationPermission({ board: ["update"] }),
    async (c) => {
      const { id } = c.req.valid("param");
      const organizationId = c.get("organizationId");
      const unarchivedBoard = await runRoute(
        unarchiveBoardEffect(id, organizationId),
      );
      return c.json(unarchivedBoard);
    },
  );

export default board;
