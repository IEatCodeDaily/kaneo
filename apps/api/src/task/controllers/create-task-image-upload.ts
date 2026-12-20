import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  boardTable,
  organizationTable,
  taskTable,
} from "../../database/schema";
import {
  createTaskImageUploadUrl,
  validateTaskAssetUploadInput,
} from "../../storage/s3";

/**
 * Create a presigned image upload URL for a task (extracted verbatim from
 * the task group's hono face — F2-final wave A6, KFL-438: the route's
 * validation / task-context lookup / upload faces must be replayed by the
 * Effect face through the same code).
 */
export async function createTaskImageUpload(
  taskId: string,
  input: {
    filename: string;
    contentType: string;
    size: number;
    surface: "description" | "comment";
  },
) {
  try {
    validateTaskAssetUploadInput(input.contentType, input.size);
  } catch (error) {
    throw new HTTPException(400, {
      message:
        error instanceof Error
          ? error.message
          : "Invalid image upload request",
    });
  }

  const [taskContext] = await db
    .select({
      taskId: taskTable.id,
      boardId: taskTable.boardId,
      organizationId: organizationTable.id,
    })
    .from(taskTable)
    .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
    .innerJoin(
      organizationTable,
      eq(boardTable.organizationId, organizationTable.id),
    )
    .where(eq(taskTable.id, taskId))
    .limit(1);

  if (!taskContext) {
    throw new HTTPException(404, { message: "Task not found" });
  }

  try {
    const upload = await createTaskImageUploadUrl({
      organizationId: taskContext.organizationId,
      boardId: taskContext.boardId,
      taskId: taskContext.taskId,
      surface: input.surface,
      filename: input.filename,
      contentType: input.contentType,
    });

    return upload;
  } catch (error) {
    throw new HTTPException(503, {
      message:
        error instanceof Error
          ? error.message
          : "Image uploads are not configured",
    });
  }
}
