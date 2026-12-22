import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import * as v from "valibot";
import db, { schema } from "../database";
import { validateParams } from "../effect/http/wire";
import { getResourcePrivilege, privilegeAllows } from "../resource-access";
import { getPrivateObject } from "../storage/s3";
import { resolveAssetBearerOrCookie } from "../utils/authenticate-api-request";
import { validateOrganizationAccess } from "../utils/validate-organization-access";

const SAFE_INLINE_ASSET_TYPES = new Set([
  "image/apng",
  "image/avif",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

function buildContentDisposition(filename: string, inline: boolean) {
  const normalized = filename
    .normalize("NFC")
    .replace(/[\r\n"]/g, "")
    .trim();
  const safeFilename = normalized || "file";
  const asciiFallback =
    safeFilename
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\\/]/g, "-")
      .replace(/[^\x20-\x7E]+/g, "_")
      .replace(/\s+/g, " ")
      .trim() || "file";
  const encodedFilename = encodeURIComponent(safeFilename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  const disposition = inline ? "inline" : "attachment";
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedFilename}`;
}

export const assetParamsSchema = v.object({ id: v.string() });

export async function getAssetHandler(
  request: Request,
  params: Record<string, string>,
) {
  const validated = await validateParams(assetParamsSchema, params);
  if (validated instanceof Response) return validated;
  const { id } = validated;
  const [asset] = await db
    .select({
      id: schema.assetTable.id,
      objectKey: schema.assetTable.objectKey,
      mimeType: schema.assetTable.mimeType,
      filename: schema.assetTable.filename,
      organizationId: schema.assetTable.organizationId,
      boardId: schema.assetTable.boardId,
      repoId: schema.assetTable.repoId,
      isPublic: schema.boardTable.isPublic,
    })
    .from(schema.assetTable)
    .leftJoin(
      schema.boardTable,
      eq(schema.assetTable.boardId, schema.boardTable.id),
    )
    .where(eq(schema.assetTable.id, id))
    .limit(1);

  if (!asset) {
    throw new HTTPException(404, { message: "Asset not found" });
  }

  let userId = "";
  let apiKeyId: string | undefined;
  try {
    ({ userId, apiKeyId } = await resolveAssetBearerOrCookie(request));
  } catch (error) {
    if (!asset.repoId) throw error;
    // Repo media must be fetchable by GitHub's image proxy. The asset ID is
    // unguessable and the owning repo/organization still controls deletion.
  }

  if (userId) {
    await validateOrganizationAccess(
      userId,
      asset.organizationId,
      apiKeyId,
    );
    if (asset.boardId) {
      const privilege = await getResourcePrivilege({
        organizationId: asset.organizationId,
        resourceType: "board",
        resourceId: asset.boardId,
        userId,
      });
      if (!privilegeAllows(privilege, "view")) {
        throw new HTTPException(404, { message: "Asset not found" });
      }
    } else if (!asset.repoId) {
      throw new HTTPException(404, { message: "Asset not found" });
    }
  } else if (!asset.repoId && !asset.isPublic) {
    // Repository media is deliberately public-by-unguessable-URL so GitHub
    // can render it in issue/PR Markdown. Task assets retain board privacy.
    throw new HTTPException(401, { message: "Unauthorized" });
  }

  try {
    const object = await getPrivateObject(asset.objectKey);
    const storedContentType =
      (object.contentType || asset.mimeType)
        .toLowerCase()
        .split(";")[0]
        ?.trim() ?? "";
    const inline = SAFE_INLINE_ASSET_TYPES.has(storedContentType);

    return new Response(object.body as BodyInit, {
      headers: {
        "Cache-Control": asset.isPublic
          ? "public, max-age=300"
          : "private, max-age=120",
        "Content-Disposition": buildContentDisposition(
          asset.filename,
          inline,
        ),
        "Content-Length": object.contentLength?.toString() || "",
        "Content-Type": inline
          ? storedContentType
          : "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        ETag: object.etag || "",
        "Last-Modified": object.lastModified?.toUTCString() || "",
      },
    });
  } catch (error) {
    console.error("Failed to stream asset:", error);
    throw new HTTPException(404, { message: "Asset object not found" });
  }
}
