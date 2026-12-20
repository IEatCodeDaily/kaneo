import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  assetTable,
  boardTable,
  organizationTable,
  taskTable,
} from "../../database/schema";
import {
  assertTaskImageKeyMatchesContext,
  isImageContentType,
  validateTaskAssetUploadInput,
} from "../../storage/s3";
import { normalizeApiServerUrl } from "../../utils/openapi-spec";

/**
 * Finalize an uploaded task image and create/update the private asset
 * record (extracted verbatim from the task group's hono face — F2-final
 * wave A6, KFL-438). `requestOrigin` is the caller face's origin
 * (hono: new URL(c.req.url).origin; effect face: new URL(request.url).origin).
 */
export async function finalizeTaskImageUpload(
  taskId: string,
  input: {
    key: string;
    filename: string;
    contentType: string;
    size: number;
    surface: "description" | "comment";
  },
  userId: string,
  requestOrigin: string,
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

  const normalizedKey = input.key.trim();
  if (
    !assertTaskImageKeyMatchesContext(normalizedKey, {
      organizationId: taskContext.organizationId,
      boardId: taskContext.boardId,
      taskId: taskContext.taskId,
      surface: input.surface,
    })
  ) {
    throw new HTTPException(400, {
      message: "Image upload key does not match the task context.",
    });
  }

  const [existingAsset] = await db
    .select({ id: assetTable.id })
    .from(assetTable)
    .where(eq(assetTable.objectKey, normalizedKey))
    .limit(1);

  const [asset] = existingAsset
    ? await db
        .update(assetTable)
        .set({
          organizationId: taskContext.organizationId,
          boardId: taskContext.boardId,
          taskId: taskContext.taskId,
          filename: input.filename,
          mimeType: input.contentType,
          size: input.size,
          kind: isImageContentType(input.contentType) ? "image" : "attachment",
          surface: input.surface,
          createdBy: userId || null,
        })
        .where(eq(assetTable.id, existingAsset.id))
        .returning({
          id: assetTable.id,
        })
    : await db
        .insert(assetTable)
        .values({
          organizationId: taskContext.organizationId,
          boardId: taskContext.boardId,
          taskId: taskContext.taskId,
          objectKey: normalizedKey,
          filename: input.filename,
          mimeType: input.contentType,
          size: input.size,
          kind: isImageContentType(input.contentType) ? "image" : "attachment",
          surface: input.surface,
          createdBy: userId || null,
        })
        .returning({
          id: assetTable.id,
        });

  const apiBaseUrl = normalizeApiServerUrl(
    process.env.KANEO_API_URL || requestOrigin,
  );
  return {
    id: asset.id,
    url: `${apiBaseUrl}/asset/${asset.id}`,
  };
}
