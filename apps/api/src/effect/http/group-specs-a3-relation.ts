import * as v from "valibot";
import { createTaskRelationEffect } from "../../task-relation/controllers/create-task-relation";
import { deleteTaskRelationEffect } from "../../task-relation/controllers/delete-task-relation";
import { getBoardTaskRelationsEffect } from "../../task-relation/controllers/get-board-task-relations";
import { getTaskRelationsEffect } from "../../task-relation/controllers/get-task-relations";
import { taskRelationSources } from "../../utils/organization-access-middleware";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave A3 spec (KFL-438): task-relation (4 routes). The POST and
 * DELETE org resolution used to be INLINE hono middleware; it is promoted
 * into the shared organizationAccess helpers (fromSourceTask /
 * fromTaskRelation) so both faces replay ONE implementation with the exact
 * 404 faces the inline resolvers threw.
 */

type Sources = WireEndpointConfig["orgSources"];

const fromBoard: Sources = [
  { type: "lookup", resource: "board", idKey: "boardId" },
];
const fromTaskId: Sources = [
  { type: "lookup", resource: "task", idKey: "taskId" },
  { type: "query", key: "organizationId" },
];
// ONE definition with the hono face: the exported taskRelationSources.
const fromSourceTask: Sources = taskRelationSources(
  "sourceTask",
  "sourceTaskId",
);
const fromTaskRelation: Sources = taskRelationSources("taskRelation", "id");

export const taskRelationSpec: GroupSpec = {
  id: "task-relation",
  prefix: "/api/task-relation",
  endpoints: [
    checked<"GET", "/task-relation/board/:boardId">()({
      id: "getBoardTaskRelations",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard,
      core: ({ params, organizationId, userId }) =>
        getBoardTaskRelationsEffect(
          params.boardId ?? "",
          organizationId,
          userId,
        ),
    }),
    checked<"GET", "/task-relation/:taskId">()({
      id: "getTaskRelations",
      method: "GET",
      path: "/:taskId",
      orgSources: fromTaskId,
      core: ({ params, organizationId }) =>
        getTaskRelationsEffect(params.taskId ?? "", organizationId),
    }),
    checked<"POST", "/task-relation">()({
      id: "createTaskRelation",
      method: "POST",
      path: "/",
      bodySchema: v.object({
        sourceTaskId: v.string(),
        targetTaskId: v.string(),
        relationType: v.picklist(["subtask", "blocks", "related"]),
      }),
      orgSources: fromSourceTask,
      orgInline: true,
      permission: { task: ["update"] },
      core: ({ body, userId, organizationId }) =>
        createTaskRelationEffect({
          sourceTaskId: body.sourceTaskId as string,
          targetTaskId: body.targetTaskId as string,
          relationType: body.relationType as "subtask" | "blocks" | "related",
          userId,
          organizationId,
        }),
    }),
    checked<"DELETE", "/task-relation/:id">()({
      id: "deleteTaskRelation",
      method: "DELETE",
      path: "/:id",
      orgSources: fromTaskRelation,
      orgInline: true,
      permission: { task: ["update"] },
      core: ({ params, userId }) =>
        deleteTaskRelationEffect(params.id ?? "", userId),
    }),
  ],
};
