import { Effect } from "effect";
import * as v from "valibot";
import { archiveBoardEffect } from "../../board/controllers/archive-board";
import { createBoardEffect } from "../../board/controllers/create-board";
import { deleteBoardEffect } from "../../board/controllers/delete-board";
import { getBoardEffect } from "../../board/controllers/get-board";
import { getBoardsEffect } from "../../board/controllers/get-boards";
import { unarchiveBoardEffect } from "../../board/controllers/unarchive-board";
import { updateBoardEffect } from "../../board/controllers/update-board";
import { renameBoardKey } from "../../identity/rename-identity";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave A4 spec (KFL-438): board (8 routes). renameBoardKey is the
 * identity helper (plain async) - wrapped in Effect.promise like the hono
 * face.
 */

type Sources = WireEndpointConfig["orgSources"];

const fromQueryOrg: Sources = [{ type: "query", key: "organizationId" }];
const fromBodyOrg: Sources = [{ type: "body", key: "organizationId" }];
const fromBoard: Sources = [{ type: "lookup", resource: "board", idKey: "id" }];

const boardInput = v.object({
  name: v.string(),
  icon: v.string(),
  slug: v.string(),
  description: v.string(),
  isPublic: v.boolean(),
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
});

export const boardSpec: GroupSpec = {
  id: "board",
  prefix: "/api/board",
  endpoints: [
    checked<"GET", "/board">()({
      id: "getBoards",
      method: "GET",
      path: "/",
      querySchema: v.object({
        organizationId: v.string(),
        includeArchived: v.optional(v.string()),
        teamId: v.optional(v.string()),
      }),
      orgSources: fromQueryOrg,
      core: ({ query, userId, organizationId }) =>
        getBoardsEffect(
          organizationId,
          userId,
          query?.includeArchived === "true",
          query?.teamId as string | undefined,
        ),
    }),
    checked<"POST", "/board">()({
      id: "createBoard",
      method: "POST",
      path: "/",
      bodySchema: v.object({
        name: v.string(),
        organizationId: v.string(),
        icon: v.string(),
        slug: v.string(),
      }),
      orgSources: fromBodyOrg,
      permission: { board: ["create"] },
      core: ({ body, organizationId, userId }) =>
        createBoardEffect(
          organizationId,
          body.name as string,
          body.icon as string,
          body.slug as string,
          userId,
        ),
    }),
    {
      id: "renameBoardKey",
      method: "PUT",
      path: "/:id/key",
      bodySchema: v.object({ key: v.string() }),
      orgSources: fromBoard,
      permission: { board: ["update"] },
      core: ({ params, organizationId, body }) =>
        Effect.promise(() =>
          renameBoardKey(params.id ?? "", organizationId, body.key as string),
        ),
    },
    checked<"GET", "/board/:id">()({
      id: "getBoard",
      method: "GET",
      path: "/:id",
      orgSources: fromBoard,
      core: ({ params, organizationId }) =>
        getBoardEffect(params.id ?? "", organizationId),
    }),
    checked<"PUT", "/board/:id">()({
      id: "updateBoard",
      method: "PUT",
      path: "/:id",
      bodySchema: boardInput,
      orgSources: fromBoard,
      permission: { board: ["update"] },
      core: ({ params, body, organizationId }) =>
        updateBoardEffect(
          params.id ?? "",
          body.name as string,
          body.icon as string,
          body.slug as string,
          body.description as string,
          body.isPublic as boolean,
          organizationId,
          body.subtaskDepthLimit as number | undefined,
          body.defaultAssigneeId as string | null | undefined,
          body.defaultAssigneeTeamId as string | null | undefined,
          body.ownerId as string | null | undefined,
          body.ownerTeamId as string | null | undefined,
        ),
    }),
    checked<"DELETE", "/board/:id">()({
      id: "deleteBoard",
      method: "DELETE",
      path: "/:id",
      orgSources: fromBoard,
      permission: { board: ["delete"] },
      core: ({ params, organizationId }) =>
        deleteBoardEffect(params.id ?? "", organizationId),
    }),
    checked<"PUT", "/board/:id/archive">()({
      id: "archiveBoard",
      method: "PUT",
      path: "/:id/archive",
      orgSources: fromBoard,
      permission: { board: ["update"] },
      core: ({ params, organizationId }) =>
        archiveBoardEffect(params.id ?? "", organizationId),
    }),
    {
      id: "unarchiveBoard",
      method: "PUT",
      path: "/:id/unarchive",
      orgSources: fromBoard,
      permission: { board: ["update"] },
      core: ({ params, organizationId }) =>
        unarchiveBoardEffect(params.id ?? "", organizationId),
    },
  ],
};
