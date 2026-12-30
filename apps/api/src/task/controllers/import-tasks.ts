import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { getBoardAssigneeEffect } from "../../board/assignee";
import { boardTable, columnTable, taskTable } from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { HTTPException } from "../../http-exception";
import { BoardNotFoundError } from "../errors";
import {
  coercePriority,
  coerceStatus,
  getValidTaskStatusesEffect,
  resolveStatusByTypeEffect,
} from "../validate-task-fields";
import { claimTaskNumbersEffect } from "./claim-task-numbers";

export type ImportTask = {
  title: string;
  description?: string;
  status: string;
  priority?: string;
  startDate?: string | null;
  dueDate?: string | null;
  userId?: string | null;
};

export const importTasksEffect = Effect.fn("task.importTasks")(function* (
  boardId: string,
  tasksToImport: ImportTask[],
  currentUserId?: string,
) {
  const database = yield* Database;
  const project = yield* database.query((db) =>
    db.query.boardTable.findFirst({
      where: eq(boardTable.id, boardId),
    }),
  );

  if (!project) {
    return yield* new BoardNotFoundError({ message: "Board not found" });
  }

  const claimed =
    tasksToImport.length > 0
      ? yield* claimTaskNumbersEffect(boardId, tasksToImport.length)
      : null;
  let taskNumber = claimed === null ? 0 : claimed - 1;
  const validStatuses = yield* getValidTaskStatusesEffect(boardId);
  const fallbackStatus =
    (yield* resolveStatusByTypeEffect(boardId, "backlog")) ?? "planned";
  const boardAssignee = yield* getBoardAssigneeEffect(boardId);

  const results: Array<
    | { success: true; task: unknown; warnings?: string[] }
    | { success: false; error: string; task: ImportTask }
  > = [];

  for (const taskData of tasksToImport) {
    const outcome = yield* Effect.gen(function* () {
      const { status, warning: statusWarning } = coerceStatus(
        taskData.status,
        validStatuses,
        fallbackStatus,
      );
      const { priority, warning: priorityWarning } = coercePriority(
        taskData.priority || "low",
      );
      const warnings = [statusWarning, priorityWarning].filter(
        (warning): warning is string => Boolean(warning),
      );

      const column = yield* database.query((db) =>
        db.query.columnTable.findFirst({
          where: and(
            eq(columnTable.boardId, boardId),
            eq(columnTable.slug, status),
          ),
        }),
      );

      const [createdTask] = yield* database.query((db) =>
        db
          .insert(taskTable)
          .values({
            boardId,
            ...(taskData.userId ? { userId: taskData.userId } : boardAssignee),
            title: taskData.title,
            status,
            columnId: column?.id ?? null,
            startDate: taskData.startDate ? new Date(taskData.startDate) : null,
            dueDate: taskData.dueDate ? new Date(taskData.dueDate) : null,
            description: taskData.description || "",
            priority,
            number: ++taskNumber,
          })
          .returning(),
      );

      if (createdTask) {
        yield* Effect.promise(() =>
          Promise.resolve(
            publishEvent("task.created", {
              ...createdTask,
              taskId: createdTask.id,
              userId: createdTask.userId ?? "",
              currentUserId: currentUserId ?? "",
              type: "create",
              content: "imported the task",
              importedToDefault: !taskData.userId,
            }),
          ),
        );

        return {
          success: true,
          task: createdTask,
          ...(warnings.length > 0 && { warnings }),
        } as const;
      }
      return {
        success: false,
        error: "Failed to create task",
        task: taskData,
      } as const;
    }).pipe(
      Effect.catch((error) => {
        // An HTTPException keeps its route semantics (pre-migration rethrow);
        // anything else becomes a per-row failure and the import continues.
        if (error instanceof HTTPException) return Effect.fail(error);
        const cause = (error as { cause?: unknown }).cause;
        return Effect.succeed({
          success: false,
          error:
            cause instanceof Error
              ? cause.message
              : error instanceof Error
                ? error.message
                : "Unknown error",
          task: taskData,
        });
      }),
    );
    results.push(outcome);
  }

  return {
    importedAt: new Date().toISOString(),
    project: {
      id: project.id,
      name: project.name,
      slug: project.slug,
    },
    results: {
      total: tasksToImport.length,
      successful: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      tasks: results,
    },
  };
});

/** Promise boundary (same signature as before the migration). */
const importTasks = (
  boardId: string,
  tasksToImport: ImportTask[],
  currentUserId?: string,
) =>
  Effect.runPromise(importTasksEffect(boardId, tasksToImport, currentUserId));

export default importTasks;
