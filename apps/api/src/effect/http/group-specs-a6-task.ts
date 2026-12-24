import { Effect } from "effect";
import { HTTPException } from "../../http-exception";
import * as v from "valibot";
import { getTaskRepoItemLinksEffect } from "../../repo/controllers/repo-task-links";
import { bulkUpdateTasksEffect } from "../../task/controllers/bulk-update-tasks";
import { createTaskEffect } from "../../task/controllers/create-task";
import { createTaskImageUpload } from "../../task/controllers/create-task-image-upload";
import { deleteTaskEffect } from "../../task/controllers/delete-task";
import { exportTasksEffect } from "../../task/controllers/export-tasks";
import { finalizeTaskImageUpload } from "../../task/controllers/finalize-task-image-upload";
import { getMyTasksEffect } from "../../task/controllers/get-my-tasks";
import { getTaskEffect } from "../../task/controllers/get-task";
import { getTasksEffect } from "../../task/controllers/get-tasks";
import { getTrashedTasksEffect } from "../../task/controllers/get-trashed-tasks";
import type { ImportTask } from "../../task/controllers/import-tasks";
import { importTasksEffect } from "../../task/controllers/import-tasks";
import { listParentCandidates } from "../../task/controllers/list-parent-candidates";
import { moveTaskEffect } from "../../task/controllers/move-task";
import { permanentlyDeleteTaskEffect } from "../../task/controllers/permanently-delete-task";
import { reorderTasksEffect } from "../../task/controllers/reorder-tasks";
import { restoreTaskEffect } from "../../task/controllers/restore-task";
import { setTaskArchivedEffect } from "../../task/controllers/set-task-archived";
import {
  isFollowingTaskEffect,
  setTaskFollowingEffect,
} from "../../task/controllers/set-task-following";
import { updateTaskEffect } from "../../task/controllers/update-task";
import { updateTaskAssigneeEffect } from "../../task/controllers/update-task-assignee";
import { updateTaskDescriptionEffect } from "../../task/controllers/update-task-description";
import { updateTaskDueDateEffect } from "../../task/controllers/update-task-due-date";
import { updateTaskPriorityEffect } from "../../task/controllers/update-task-priority";
import { updateTaskStatusEffect } from "../../task/controllers/update-task-status";
import { updateTaskTitleEffect } from "../../task/controllers/update-task-title";
import { VALID_PRIORITIES } from "../../task/validate-task-fields";
import { organizationAccess } from "../../utils/organization-access-middleware";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";

/**
 * F2-final wave A6 spec (KFL-438): task (28 routes) — the group entry is
 * registered LAST in createApp (after organization), and the endpoints
 * keep the hono face's registration order (static/list-by-parent segments
 * before the "/:id" catch-all). Face-level conversions the hono handlers
 * perform inline are replayed here, at the spec site: truthiness date
 * coercions, the bulk guards, my-tasks query defaults, and the assignee
 * ""->null normalization. The two image-upload routes consume the
 * PROMOTED controllers (extracted from the hono face, which imports the
 * same modules).
 */

type Endpoint = GroupSpec["endpoints"][number];
type Sources = Endpoint["orgSources"];

const fromBoard = (idKey = "boardId"): Sources =>
  organizationAccess.taskBoardSources(idKey);
const fromTask = (): Sources => organizationAccess.taskSources();
const fromParam = (key: string): Sources => [{ type: "param", key }];

export const taskSpec: GroupSpec = {
  id: "task",
  prefix: "/api/task",
  endpoints: [
    {
      id: "parentCandidates",
      method: "GET",
      path: "/parent-candidates/:organizationId",
      orgSources: fromParam("organizationId"),
      core: ({ params }) =>
        Effect.promise(() => listParentCandidates(params.organizationId ?? "")),
    },
    checked<"GET", "/task/my-tasks">()({
      id: "myTasks",
      method: "GET",
      path: "/my-tasks",
      orgAccess: false,
      orgSources: [],
      querySchema: v.object({
        organizationId: v.optional(v.string()),
        relation: v.optional(
          v.picklist(["assigned", "created", "team", "followed", "all"]),
        ),
        includeCompleted: v.optional(v.picklist(["true", "false"])),
        limit: v.optional(v.pipe(v.string(), v.transform(Number))),
        offset: v.optional(v.pipe(v.string(), v.transform(Number))),
      }),
      core: ({ userId, query }) =>
        getMyTasksEffect({
          userId,
          organizationId: query.organizationId as string | undefined,
          relation:
            (query.relation as
              | "assigned"
              | "created"
              | "team"
              | "followed"
              | "all"
              | undefined) ?? "all",
          includeCompleted: query.includeCompleted === "true",
          limit: query.limit as number | undefined,
          offset: query.offset as number | undefined,
        }),
    }),
    checked<"GET", "/task/tasks/:boardId">()({
      id: "listTasks",
      method: "GET",
      path: "/tasks/:boardId",
      orgSources: fromBoard("boardId"),
      querySchema: v.optional(
        v.object({
          status: v.optional(v.string()),
          priority: v.optional(v.string()),
          assigneeId: v.optional(v.string()),
          page: v.optional(v.pipe(v.string(), v.transform(Number))),
          limit: v.optional(v.pipe(v.string(), v.transform(Number))),
          sortBy: v.optional(
            v.picklist([
              "createdAt",
              "priority",
              "dueDate",
              "position",
              "title",
              "number",
            ]),
          ),
          sortOrder: v.optional(v.picklist(["asc", "desc"])),
          dueBefore: v.optional(v.string()),
          dueAfter: v.optional(v.string()),
        }),
      ),
      core: ({ params, query }) => getTasksEffect(params.boardId ?? "", query),
    }),
    checked<"PATCH", "/task/reorder/:boardId">()({
      id: "reorderTasks",
      method: "PATCH",
      path: "/reorder/:boardId",
      bodySchema: v.object({
        tasks: v.pipe(
          v.array(
            v.object({
              id: v.string(),
              position: v.pipe(v.number(), v.integer(), v.minValue(0)),
              status: v.string(),
            }),
          ),
          v.minLength(1),
        ),
      }),
      orgSources: fromBoard("boardId"),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        reorderTasksEffect(
          params.boardId ?? "",
          body.tasks as Array<{ id: string; position: number; status: string }>,
          userId,
        ),
    }),
    checked<"PATCH", "/task/bulk">()({
      id: "bulkUpdateTasks",
      method: "PATCH",
      path: "/bulk",
      orgAccess: false,
      orgSources: [],
      bodySchema: v.object({
        taskIds: v.pipe(v.array(v.string()), v.minLength(1)),
        operation: v.picklist([
          "updateStatus",
          "updatePriority",
          "updateAssignee",
          "updateTeam",
          "delete",
          "addLabel",
          "removeLabel",
          "updateDueDate",
          "archive",
          "unarchive",
        ] as const),
        value: v.optional(v.nullable(v.string())),
      }),
      core: ({ body, userId }) =>
        Effect.gen(function* () {
          // The hono face's inline guards, replayed verbatim (spec sites —
          // sanctioned census class, README row wave A6).
          if (!userId) {
            throw new HTTPException(401, { message: "Unauthorized" });
          }
          const operation = body.operation as string;
          const value = body.value as string | undefined;
          if (
            operation !== "delete" &&
            operation !== "updateDueDate" &&
            operation !== "archive" &&
            operation !== "unarchive" &&
            value === undefined
          ) {
            throw new HTTPException(400, {
              message: "Value is required for this operation",
            });
          }
          return yield* bulkUpdateTasksEffect({
            taskIds: body.taskIds as string[],
            operation: operation as Parameters<
              typeof bulkUpdateTasksEffect
            >[0]["operation"],
            value,
            userId,
          });
        }),
    }),
    checked<"POST", "/task/:boardId">()({
      id: "createTask",
      method: "POST",
      path: "/:boardId",
      bodySchema: v.object({
        title: v.string(),
        description: v.string(),
        startDate: v.optional(v.string()),
        dueDate: v.optional(v.string()),
        priority: v.picklist(VALID_PRIORITIES),
        status: v.string(),
        userId: v.optional(v.string()),
        teamId: v.optional(v.string()),
      }),
      orgSources: fromBoard("boardId"),
      permission: { task: ["create"] },
      core: ({ params, body, userId }) =>
        createTaskEffect({
          boardId: params.boardId ?? "",
          currentUserId: userId,
          userId: body.userId as string | undefined,
          teamId: body.teamId as string | undefined,
          title: body.title as string,
          description: body.description as string,
          startDate: body.startDate
            ? new Date(body.startDate as string)
            : undefined,
          dueDate: body.dueDate ? new Date(body.dueDate as string) : undefined,
          priority: body.priority as string,
          status: body.status as string,
        }),
    }),
    checked<"GET", "/task/:id">()({
      id: "getTask",
      method: "GET",
      path: "/:id",
      orgSources: fromTask(),
      core: ({ params }) => getTaskEffect(params.id ?? ""),
    }),
    {
      id: "listTaskRepoLinks",
      method: "GET",
      path: "/:id/repo-links",
      orgSources: fromTask(),
      core: ({ params, organizationId }) =>
        // The exported Effect twin of the hono face's promise boundary;
        // typed failures map through runRoute exactly like the hono face's
        // onError (same handleAppError).
        getTaskRepoItemLinksEffect(params.id ?? "", organizationId),
    },
    checked<"PUT", "/task/move/:id">()({
      id: "moveTask",
      method: "PUT",
      path: "/move/:id",
      bodySchema: v.object({
        destinationBoardId: v.string(),
        destinationStatus: v.optional(v.string()),
      }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        moveTaskEffect({
          taskId: params.id ?? "",
          destinationBoardId: body.destinationBoardId as string,
          destinationStatus: body.destinationStatus as string | undefined,
          currentUserId: userId,
        }),
    }),
    checked<"PUT", "/task/:id">()({
      id: "updateTask",
      method: "PUT",
      path: "/:id",
      bodySchema: v.object({
        title: v.string(),
        description: v.string(),
        startDate: v.optional(v.string()),
        dueDate: v.optional(v.string()),
        priority: v.picklist(VALID_PRIORITIES),
        status: v.string(),
        boardId: v.string(),
        position: v.number(),
        userId: v.optional(v.string()),
      }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        updateTaskEffect(
          params.id ?? "",
          body.title as string,
          body.status as string,
          body.startDate ? new Date(body.startDate as string) : undefined,
          body.dueDate ? new Date(body.dueDate as string) : undefined,
          body.boardId as string,
          body.description as string,
          body.priority as string,
          body.position as number,
          body.userId as string | undefined,
          userId,
        ),
    }),
    checked<"GET", "/task/export/:boardId">()({
      id: "exportTasks",
      method: "GET",
      path: "/export/:boardId",
      orgSources: fromBoard("boardId"),
      core: ({ params }) => exportTasksEffect(params.boardId ?? ""),
    }),
    checked<"POST", "/task/import/:boardId">()({
      id: "importTasks",
      method: "POST",
      path: "/import/:boardId",
      bodySchema: v.object({
        tasks: v.array(
          v.object({
            title: v.string(),
            description: v.optional(v.string()),
            status: v.string(),
            priority: v.optional(v.string()),
            startDate: v.optional(v.nullable(v.string())),
            dueDate: v.optional(v.nullable(v.string())),
            userId: v.optional(v.nullable(v.string())),
          }),
        ),
      }),
      orgSources: fromBoard("boardId"),
      permission: { task: ["create"] },
      core: ({ params, body, userId }) =>
        importTasksEffect(
          params.boardId ?? "",
          body.tasks as ImportTask[],
          userId,
        ),
    }),
    {
      id: "listTrashedBoardTasks",
      method: "GET",
      path: "/trash/board/:boardId",
      orgSources: fromBoard("boardId"),
      core: ({ params }) =>
        getTrashedTasksEffect({ boardId: params.boardId ?? "" }),
    },
    checked<"GET", "/task/trash/organization/:organizationId">()({
      id: "listTrashedOrganizationTasks",
      method: "GET",
      path: "/trash/organization/:organizationId",
      orgSources: fromParam("organizationId"),
      core: ({ params }) =>
        getTrashedTasksEffect({ organizationId: params.organizationId ?? "" }),
    }),
    checked<"POST", "/task/trash/:id/restore">()({
      id: "restoreTask",
      method: "POST",
      path: "/trash/:id/restore",
      orgSources: fromTask(),
      permission: { task: ["delete"] },
      core: ({ params, userId }) => restoreTaskEffect(params.id ?? "", userId),
    }),
    checked<"DELETE", "/task/trash/:id">()({
      id: "permanentlyDeleteTask",
      method: "DELETE",
      path: "/trash/:id",
      orgSources: fromTask(),
      permission: { task: ["delete"] },
      core: ({ params, userId }) =>
        permanentlyDeleteTaskEffect(params.id ?? "", userId),
    }),
    checked<"DELETE", "/task/:id">()({
      id: "deleteTask",
      method: "DELETE",
      path: "/:id",
      orgSources: fromTask(),
      permission: { task: ["delete"] },
      core: ({ params, userId }) => deleteTaskEffect(params.id ?? "", userId),
    }),
    checked<"PUT", "/task/status/:id">()({
      id: "updateTaskStatus",
      method: "PUT",
      path: "/status/:id",
      bodySchema: v.object({ status: v.string() }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        updateTaskStatusEffect({
          id: params.id ?? "",
          status: body.status as string,
          currentUserId: userId,
        }),
    }),
    checked<"GET", "/task/following/:id">()({
      id: "isFollowingTask",
      method: "GET",
      path: "/following/:id",
      orgSources: fromTask(),
      core: ({ params, userId }) =>
        Effect.map(
          isFollowingTaskEffect({ taskId: params.id ?? "", userId }),
          (following) => ({ following }),
        ),
    }),
    checked<"PUT", "/task/following/:id">()({
      id: "setTaskFollowing",
      method: "PUT",
      path: "/following/:id",
      bodySchema: v.object({ following: v.boolean() }),
      orgSources: fromTask(),
      core: ({ params, body, userId }) =>
        setTaskFollowingEffect({
          taskId: params.id ?? "",
          userId,
          following: body.following as boolean,
        }),
    }),
    checked<"PUT", "/task/archived/:id">()({
      id: "setTaskArchived",
      method: "PUT",
      path: "/archived/:id",
      bodySchema: v.object({ archived: v.boolean() }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        setTaskArchivedEffect({
          id: params.id ?? "",
          archived: body.archived as boolean,
          currentUserId: userId,
        }),
    }),
    checked<"PUT", "/task/priority/:id">()({
      id: "updateTaskPriority",
      method: "PUT",
      path: "/priority/:id",
      bodySchema: v.object({ priority: v.picklist(VALID_PRIORITIES) }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        updateTaskPriorityEffect({
          id: params.id ?? "",
          priority: body.priority as string,
          currentUserId: userId,
        }),
    }),
    checked<"PUT", "/task/assignee/:id">()({
      id: "updateTaskAssignee",
      method: "PUT",
      path: "/assignee/:id",
      bodySchema: v.object({
        userId: v.optional(v.nullable(v.string())),
        teamId: v.optional(v.nullable(v.string())),
      }),
      orgSources: fromTask(),
      permission: { task: ["assign"] },
      core: ({ params, body, userId, organizationId }) => {
        // Truthiness normalization from the hono face: "" means "no
        // assignee" (FK columns reject empty strings with a 500).
        const rawUserId = body.userId as string | null | undefined;
        const rawTeamId = body.teamId as string | null | undefined;
        return updateTaskAssigneeEffect({
          id: params.id ?? "",
          userId: rawUserId ? rawUserId : null,
          teamId: rawTeamId ? rawTeamId : null,
          currentUserId: userId,
          organizationId,
        });
      },
    }),
    checked<"PUT", "/task/due-date/:id">()({
      id: "updateTaskDueDate",
      method: "PUT",
      path: "/due-date/:id",
      bodySchema: v.object({ dueDate: v.optional(v.string()) }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) => {
        // hono: `const { dueDate = null } = valid(json)` + truthiness
        // coercion — "" and absent both clear the date.
        const dueDate = (body.dueDate as string | undefined) ?? null;
        return updateTaskDueDateEffect({
          id: params.id ?? "",
          dueDate: dueDate ? new Date(dueDate) : null,
          currentUserId: userId,
        });
      },
    }),
    checked<"PUT", "/task/title/:id">()({
      id: "updateTaskTitle",
      method: "PUT",
      path: "/title/:id",
      bodySchema: v.object({ title: v.string() }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        updateTaskTitleEffect({
          id: params.id ?? "",
          title: body.title as string,
          currentUserId: userId,
        }),
    }),
    checked<"PUT", "/task/image-upload/:id">()({
      id: "createTaskImageUpload",
      method: "PUT",
      path: "/image-upload/:id",
      bodySchema: v.object({
        filename: v.string(),
        contentType: v.string(),
        size: v.number(),
        surface: v.picklist(["description", "comment"] as const),
      }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body }) =>
        // Promoted controller; the object form keeps its HTTPException faces
        // (400/404/503) on the error channel so runRoute maps them through
        // toHttpException exactly like the hono face (the shorthand turns
        // rejections into UnknownError defects -> 500).
        Effect.tryPromise({
          try: () =>
            createTaskImageUpload(params.id ?? "", {
              filename: body.filename as string,
              contentType: body.contentType as string,
              size: body.size as number,
              surface: body.surface as "description" | "comment",
            }),
          catch: (error: unknown) => error,
        }),
    }),
    checked<"POST", "/task/image-upload/:id/finalize">()({
      id: "finalizeTaskImageUpload",
      method: "POST",
      path: "/image-upload/:id/finalize",
      bodySchema: v.object({
        key: v.string(),
        filename: v.string(),
        contentType: v.string(),
        size: v.number(),
        surface: v.picklist(["description", "comment"] as const),
      }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId, request }) =>
        Effect.tryPromise({
          try: () =>
            finalizeTaskImageUpload(
              params.id ?? "",
              {
                key: body.key as string,
                filename: body.filename as string,
                contentType: body.contentType as string,
                size: body.size as number,
                surface: body.surface as "description" | "comment",
              },
              userId,
              new URL(request.url).origin,
            ),
          catch: (error: unknown) => error,
        }),
    }),
    checked<"PUT", "/task/description/:id">()({
      id: "updateTaskDescription",
      method: "PUT",
      path: "/description/:id",
      bodySchema: v.object({ description: v.string() }),
      orgSources: fromTask(),
      permission: { task: ["update"] },
      core: ({ params, body, userId }) =>
        updateTaskDescriptionEffect({
          id: params.id ?? "",
          description: body.description as string,
          currentUserId: userId,
        }),
    }),
  ],
};
