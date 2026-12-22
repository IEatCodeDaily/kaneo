import { Effect } from "effect";
import * as v from "valibot";
import createComment from "../../comment/controllers/create-comment";
import deleteComment from "../../comment/controllers/delete-comment";
import { getCommentsEffect } from "../../comment/controllers/get-comments";
import updateComment from "../../comment/controllers/update-comment";
import { assignMilestoneToTaskEffect } from "../../milestone/controllers/assign-milestone-to-task";
import { deleteMilestoneEffect } from "../../milestone/controllers/delete-milestone";
import { getMilestoneEffect } from "../../milestone/controllers/get-milestone";
import { getMilestonesByBoardIdEffect } from "../../milestone/controllers/get-milestones-by-board-id";
import { updateMilestoneEffect } from "../../milestone/controllers/update-milestone";
import {
  milestoneDueDateSchema,
  milestoneStatusSchema,
} from "../../milestone/index";
import { deleteWorkflowRuleEffect } from "../../workflow-rule/controllers/delete-workflow-rule";
import { getWorkflowRulesEffect } from "../../workflow-rule/controllers/get-workflow-rules";
import { upsertWorkflowRuleEffect } from "../../workflow-rule/controllers/upsert-workflow-rule";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave A1 specs (KFL-438): workflow-rule, milestone, comment.
 * Every endpoint replays the SAME middleware implementations and consumes
 * the SAME Effect core the Hono face consumes - plain-promise cores are
 * wrapped in Effect.promise so runRoute normalizes both.
 *
 * Exception: the milestone inline endpoint (createMilestone) declares a
 * stub core that the factory NEVER invokes - inline endpoints respond with
 * their literal body after the middleware chain, so no core runs.
 */

const fromBoard: WireEndpointConfig["orgSources"] = [
  { type: "lookup", resource: "board", idKey: "boardId" },
];
const fromComment: WireEndpointConfig["orgSources"] = [
  { type: "lookup", resource: "comment", idKey: "id" },
  { type: "query", key: "organizationId" },
];
const fromWorkflowRule: WireEndpointConfig["orgSources"] = [
  { type: "lookup", resource: "workflowRule", idKey: "id" },
  { type: "query", key: "organizationId" },
];
const fromTask: WireEndpointConfig["orgSources"] = [
  { type: "lookup", resource: "task", idKey: "taskId" },
  { type: "query", key: "organizationId" },
];

export const workflowRuleSpec: GroupSpec = {
  id: "workflow-rule",
  prefix: "/api/workflow-rule",
  endpoints: [
    checked<"GET", "/workflow-rule/:boardId">()({
      id: "getWorkflowRules",
      method: "GET",
      path: "/:boardId",
      orgSources: fromBoard,
      core: ({ params }) => getWorkflowRulesEffect(params.boardId ?? ""),
    }),
    checked<"PUT", "/workflow-rule/:boardId">()({
      id: "upsertWorkflowRule",
      method: "PUT",
      path: "/:boardId",
      bodySchema: v.object({
        integrationType: v.string(),
        eventType: v.string(),
        columnId: v.string(),
      }),
      orgSources: fromBoard,
      permission: { board: ["update"] },
      core: ({ params, body }) =>
        upsertWorkflowRuleEffect({
          boardId: params.boardId ?? "",
          integrationType: body.integrationType as string,
          eventType: body.eventType as string,
          columnId: body.columnId as string,
        }),
    }),
    checked<"DELETE", "/workflow-rule/:id">()({
      id: "deleteWorkflowRule",
      method: "DELETE",
      path: "/:id",
      orgSources: fromWorkflowRule,
      permission: { board: ["update"] },
      core: ({ params }) => deleteWorkflowRuleEffect(params.id ?? ""),
    }),
  ],
};

export const milestoneSpec: GroupSpec = {
  id: "milestone",
  prefix: "/api/milestone",
  endpoints: [
    checked<"GET", "/milestone/board/:boardId">()({
      id: "getMilestones",
      method: "GET",
      path: "/board/:boardId",
      orgSources: fromBoard,
      core: ({ params }) => getMilestonesByBoardIdEffect(params.boardId ?? ""),
    }),
    {
      id: "createMilestone",
      method: "POST",
      path: "/board/:boardId",
      orgSources: fromBoard,
      permission: { board: ["update"] },
      inline: {
        status: 410,
        body: { error: "Create milestones in a Project." },
      },
      // Never reached: inline endpoints are handled by the factory's
      // literal-body path - the factory still invokes this stub to
      // establish the 200 envelope before substituting (see the file doc).
      core: () => Effect.succeed(null),
    },
    checked<"GET", "/milestone/board/:boardId/:id">()({
      id: "getMilestone",
      method: "GET",
      path: "/board/:boardId/:id",
      orgSources: fromBoard,
      core: ({ params }) =>
        getMilestoneEffect(params.boardId ?? "", params.id ?? ""),
    }),
    checked<"PUT", "/milestone/board/:boardId/task/:taskId">()({
      id: "assignTaskMilestone",
      method: "PUT",
      path: "/board/:boardId/task/:taskId",
      bodySchema: v.object({ milestoneId: v.nullable(v.string()) }),
      orgSources: fromBoard,
      permission: { task: ["update"] },
      core: ({ params, body }) =>
        assignMilestoneToTaskEffect(
          params.boardId ?? "",
          params.taskId ?? "",
          (body.milestoneId as string | null) ?? null,
        ),
    }),
    checked<"PUT", "/milestone/board/:boardId/:id">()({
      id: "updateMilestone",
      method: "PUT",
      path: "/board/:boardId/:id",
      bodySchema: v.object({
        name: v.optional(v.pipe(v.string(), v.minLength(1))),
        description: v.optional(v.nullable(v.string())),
        dueDate: v.optional(v.nullable(milestoneDueDateSchema)),
        status: v.optional(milestoneStatusSchema),
        position: v.optional(v.number()),
      }),
      orgSources: fromBoard,
      permission: { board: ["update"] },
      core: ({ params, body }) =>
        updateMilestoneEffect(
          params.boardId ?? "",
          params.id ?? "",
          body as Parameters<typeof updateMilestoneEffect>[2],
        ),
    }),
    checked<"DELETE", "/milestone/board/:boardId/:id">()({
      id: "deleteMilestone",
      method: "DELETE",
      path: "/board/:boardId/:id",
      orgSources: fromBoard,
      permission: { board: ["update"] },
      core: ({ params }) =>
        deleteMilestoneEffect(params.boardId ?? "", params.id ?? ""),
    }),
  ],
};

const commentBody = v.object({ content: v.pipe(v.string(), v.minLength(1)) });

export const commentSpec: GroupSpec = {
  id: "comment",
  prefix: "/api/comment",
  endpoints: [
    {
      id: "getTaskComments",
      method: "GET",
      path: "/:taskId",
      orgSources: fromTask,
      core: ({ params }) => getCommentsEffect(params.taskId ?? ""),
    },
    {
      id: "createTaskComment",
      method: "POST",
      path: "/:taskId",
      bodySchema: commentBody,
      orgSources: fromTask,
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        Effect.promise(() =>
          createComment(params.taskId ?? "", userId, body.content as string),
        ),
    },
    {
      id: "updateTaskComment",
      method: "PUT",
      path: "/:id",
      bodySchema: commentBody,
      orgSources: fromComment,
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        Effect.promise(() =>
          updateComment(userId, params.id ?? "", body.content as string),
        ),
    },
    {
      id: "deleteTaskComment",
      method: "DELETE",
      path: "/:id",
      orgSources: fromComment,
      permission: { task: ["update"] },
      core: ({ params, userId }) =>
        Effect.promise(() => deleteComment(userId, params.id ?? "")),
    },
  ],
};
