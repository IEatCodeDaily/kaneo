import * as v from "valibot";
import { createActivityEffect } from "../../activity/controllers/create-activity";
import { createCommentEffect } from "../../activity/controllers/create-comment";
import { deleteCommentEffect } from "../../activity/controllers/delete-comment";
import { getActivitiesFromTaskIdEffect } from "../../activity/controllers/get-activities";
import { updateCommentEffect } from "../../activity/controllers/update-comment";
import { createFlagTypeEffect } from "../../flag/controllers/create-flag-type";
import { deleteFlagTypeEffect } from "../../flag/controllers/delete-flag-type";
import { getFlagTypesByBoardIdEffect } from "../../flag/controllers/get-flag-types-by-board-id";
import { getFlagsForUserEffect } from "../../flag/controllers/get-flags-for-user";
import { getTaskFlagsEffect } from "../../flag/controllers/get-task-flags";
import { raiseTaskFlagEffect } from "../../flag/controllers/raise-task-flag";
import { resolveTaskFlagEffect } from "../../flag/controllers/resolve-task-flag";
import { updateFlagTypeEffect } from "../../flag/controllers/update-flag-type";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave A2b specs (KFL-438): flag (8 routes) and activity (5
 * routes). Same middleware implementations and the same cores as the Hono
 * faces; face-level value conversions (includeResolved === "true", ?? null
 * on raise targets) are replayed in the spec cores exactly as the hono
 * faces do them.
 */

type Sources = WireEndpointConfig["orgSources"];

const fromBoard: Sources = [
  { type: "lookup", resource: "board", idKey: "boardId" },
];
const fromTaskId: Sources = [
  { type: "lookup", resource: "task", idKey: "taskId" },
  { type: "query", key: "organizationId" },
];
const fromActivity: Sources = [
  { type: "lookup", resource: "activity", idKey: "activityId" },
  { type: "query", key: "organizationId" },
];

export const flagSpec: GroupSpec = {
  id: "flag",
  prefix: "/api/flag",
  endpoints: [
    checked<"GET", "/flag/type/board/:boardId">()({
      id: "getBoardFlagTypes",
      method: "GET",
      path: "/type/board/:boardId",
      orgSources: fromBoard,
      core: ({ params }) => getFlagTypesByBoardIdEffect(params.boardId ?? ""),
    }),
    {
      id: "createFlagType",
      method: "POST",
      path: "/type",
      bodySchema: v.object({
        boardId: v.string(),
        name: v.pipe(v.string(), v.minLength(1)),
        color: v.optional(v.nullable(v.string())),
        icon: v.optional(v.nullable(v.string())),
        position: v.optional(v.number()),
      }),
      orgSources: fromBoard,
      core: ({ body }) =>
        createFlagTypeEffect(
          body as Parameters<typeof createFlagTypeEffect>[0],
        ),
    },
    {
      id: "updateFlagType",
      method: "PUT",
      path: "/type/:id",
      // The hono face mounts no org middleware here (type ids are the key).
      orgAccess: false,
      orgSources: [],
      bodySchema: v.object({
        name: v.optional(v.pipe(v.string(), v.minLength(1))),
        color: v.optional(v.nullable(v.string())),
        icon: v.optional(v.nullable(v.string())),
        position: v.optional(v.number()),
      }),
      core: ({ params, body }) =>
        updateFlagTypeEffect(
          params.id ?? "",
          body as Parameters<typeof updateFlagTypeEffect>[1],
        ),
    },
    {
      id: "deleteFlagType",
      method: "DELETE",
      path: "/type/:id",
      orgAccess: false,
      orgSources: [],
      core: ({ params }) => deleteFlagTypeEffect(params.id ?? ""),
    },
    checked<"GET", "/flag/task/:taskId">()({
      id: "getTaskFlags",
      method: "GET",
      path: "/task/:taskId",
      querySchema: v.object({
        includeResolved: v.optional(v.picklist(["true", "false"])),
      }),
      orgSources: fromTaskId,
      core: ({ params, query }) =>
        getTaskFlagsEffect(
          params.taskId ?? "",
          query.includeResolved === "true",
        ),
    }),
    checked<"POST", "/flag/task/:taskId">()({
      id: "raiseTaskFlag",
      method: "POST",
      path: "/task/:taskId",
      bodySchema: v.object({
        flagTypeId: v.string(),
        targetUserId: v.optional(v.nullable(v.string())),
        targetTeamId: v.optional(v.nullable(v.string())),
        note: v.optional(v.nullable(v.string())),
      }),
      orgSources: fromTaskId,
      core: ({ params, body, userId }) =>
        raiseTaskFlagEffect({
          taskId: params.taskId ?? "",
          flagTypeId: body.flagTypeId as string,
          flaggedBy: userId,
          targetUserId:
            (body.targetUserId as string | null | undefined) ?? null,
          targetTeamId:
            (body.targetTeamId as string | null | undefined) ?? null,
          note: (body.note as string | null | undefined) ?? null,
        }),
    }),
    checked<"POST", "/flag/:id/resolve">()({
      id: "resolveTaskFlag",
      method: "POST",
      path: "/:id/resolve",
      orgAccess: false,
      orgSources: [],
      bodySchema: v.object({
        resolveNote: v.pipe(
          v.string(),
          v.trim(),
          v.minLength(1, "A note is required to unflag"),
        ),
      }),
      core: ({ params, body, userId }) =>
        resolveTaskFlagEffect(
          params.id ?? "",
          userId,
          body.resolveNote as string,
        ),
    }),
    checked<"GET", "/flag/mine">()({
      id: "getMyFlags",
      method: "GET",
      path: "/mine",
      querySchema: v.object({ organizationId: v.optional(v.string()) }),
      orgAccess: false,
      orgSources: [],
      core: ({ query, userId }) =>
        getFlagsForUserEffect(
          userId,
          query.organizationId as string | undefined,
        ),
    }),
  ],
};

export const activitySpec: GroupSpec = {
  id: "activity",
  prefix: "/api/activity",
  endpoints: [
    checked<"GET", "/activity/:taskId">()({
      id: "getActivities",
      method: "GET",
      path: "/:taskId",
      orgSources: fromTaskId,
      core: ({ params }) => getActivitiesFromTaskIdEffect(params.taskId ?? ""),
    }),
    {
      id: "createActivity",
      method: "POST",
      path: "/create",
      bodySchema: v.object({
        taskId: v.string(),
        userId: v.string(),
        message: v.nullable(v.string()),
        type: v.string(),
        eventData: v.optional(v.nullable(v.record(v.string(), v.unknown()))),
      }),
      orgSources: fromTaskId,
      permission: { task: ["update"] },
      core: ({ body }) =>
        createActivityEffect(
          body.taskId as string,
          body.type as string,
          body.userId as string,
          body.message as string | null,
          body.eventData as Record<string, unknown> | null | undefined,
        ),
    },
    checked<"POST", "/activity/comment">()({
      id: "createComment",
      method: "POST",
      path: "/comment",
      bodySchema: v.object({ taskId: v.string(), comment: v.string() }),
      orgSources: fromTaskId,
      permission: { task: ["update"] },
      core: ({ body, userId }) =>
        createCommentEffect(
          body.taskId as string,
          userId,
          body.comment as string,
        ),
    }),
    checked<"PUT", "/activity/comment">()({
      id: "updateComment",
      method: "PUT",
      path: "/comment",
      bodySchema: v.object({ activityId: v.string(), comment: v.string() }),
      orgSources: fromActivity,
      core: ({ body, userId }) =>
        updateCommentEffect(
          userId,
          body.activityId as string,
          body.comment as string,
        ),
    }),
    checked<"DELETE", "/activity/comment">()({
      id: "deleteComment",
      method: "DELETE",
      path: "/comment",
      bodySchema: v.object({ activityId: v.string() }),
      orgSources: fromActivity,
      core: ({ body, userId }) =>
        deleteCommentEffect(userId, body.activityId as string),
    }),
  ],
};
