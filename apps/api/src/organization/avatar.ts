import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { HTTPException } from "hono/http-exception";
import * as v from "valibot";
import { schema } from "../database";
import { Database } from "../database/service";
import { validateParams } from "../effect/http/wire";
import { decodeAvatarUploadEffect, MAX_AVATAR_BYTES } from "../user/avatar";

export { MAX_AVATAR_BYTES };

/*
  The organization logo lives in the existing organization.logo text column
  (Better Auth's own field) as a data URL — no extra table, no migration.
  The public download route below serves the decoded bytes with a content
  hash ETag so sidebar/selector rendering can go through a cacheable URL.
*/
export function buildOrganizationAvatarUrl(organizationId: string) {
  return `/api/organization/avatar/${organizationId}`;
}

function toDataUrl(mimeType: string, bytes: Buffer) {
  return `data:${mimeType};base64,${bytes.toString("base64")}`;
}

const DATA_URL_PATTERN =
  /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export const saveOrganizationAvatarEffect = Effect.fn(
  "organization.saveAvatar",
)(function* ({
  organizationId,
  contentType,
  data,
}: {
  organizationId: string;
  contentType: string;
  data: string;
}) {
  const { mimeType, bytes } = yield* decodeAvatarUploadEffect({
    contentType,
    data,
  });

  const database = yield* Database;
  const [saved] = yield* database.query((db) =>
    db
      .update(schema.organizationTable)
      .set({ logo: toDataUrl(mimeType, bytes) })
      .where(eq(schema.organizationTable.id, organizationId))
      .returning({ id: schema.organizationTable.id }),
  );

  if (!saved) return null;

  const url = buildOrganizationAvatarUrl(saved.id);
  return { id: saved.id, url, size: bytes.length };
});

/** Promise boundary (same signature as before the migration). */
export const saveOrganizationAvatar = (args: {
  organizationId: string;
  contentType: string;
  data: string;
}) => Effect.runPromise(saveOrganizationAvatarEffect(args));

export const getOrganizationAvatarEffect = Effect.fn("organization.getAvatar")(
  function* (organizationId: string) {
    const database = yield* Database;
    const [organization] = yield* database.query((db) =>
      db
        .select({ logo: schema.organizationTable.logo })
        .from(schema.organizationTable)
        .where(eq(schema.organizationTable.id, organizationId))
        .limit(1),
    );

    if (!organization?.logo) return null;

    const match = DATA_URL_PATTERN.exec(organization.logo);
    if (!match) return null;

    const bytes = Buffer.from(match[2], "base64");
    const etag = `"${createHash("sha1").update(bytes).digest("hex").slice(0, 16)}"`;
    return { mimeType: match[1], bytes, etag };
  },
);

/** Promise boundary (same signature as before the migration). */
export const getOrganizationAvatar = (organizationId: string) =>
  Effect.runPromise(getOrganizationAvatarEffect(organizationId));

export const organizationAvatarParamsSchema = v.object({
  organizationId: v.string(),
});

export async function getOrganizationAvatarHandler(
  request: Request,
  params: Record<string, string>,
) {
  const validated = await validateParams(
    organizationAvatarParamsSchema,
    params,
  );
  if (validated instanceof Response) return validated;
  const { organizationId } = validated;
  const avatar = await getOrganizationAvatar(organizationId);

  if (!avatar) {
    throw new HTTPException(404, { message: "Avatar not found" });
  }

  if (request.headers.get("If-None-Match") === avatar.etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: avatar.etag },
    });
  }

  return new Response(new Uint8Array(avatar.bytes) as BodyInit, {
    headers: {
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Length": avatar.bytes.length.toString(),
      "Content-Type": avatar.mimeType,
      "X-Content-Type-Options": "nosniff",
      ETag: avatar.etag,
    },
  });
}

export const deleteOrganizationAvatarEffect = Effect.fn(
  "organization.deleteAvatar",
)(function* (organizationId: string) {
  const database = yield* Database;
  const [deleted] = yield* database.query((db) =>
    db
      .update(schema.organizationTable)
      .set({ logo: null })
      .where(eq(schema.organizationTable.id, organizationId))
      .returning({ id: schema.organizationTable.id }),
  );

  return { deleted: Boolean(deleted) };
});

/** Promise boundary (same signature as before the migration). */
export const deleteOrganizationAvatar = (organizationId: string) =>
  Effect.runPromise(deleteOrganizationAvatarEffect(organizationId));
