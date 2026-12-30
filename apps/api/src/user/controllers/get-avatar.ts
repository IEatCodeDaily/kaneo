import { eq } from "drizzle-orm";
import { Effect } from "effect";
import * as v from "valibot";
import { userAvatarTable } from "../../database/schema";
import { Database } from "../../database/service";
import { validateParams } from "../../effect/http/wire";
import { HTTPException } from "../../http-exception";

export const avatarParamsSchema = v.object({ id: v.string() });

export const getAvatarEffect = Effect.fn("user.getAvatar")(function* (
  id: string,
) {
  const database = yield* Database;
  const [avatar] = yield* database.query((db) =>
    db
      .select({
        id: userAvatarTable.id,
        mimeType: userAvatarTable.mimeType,
        size: userAvatarTable.size,
        data: userAvatarTable.data,
        updatedAt: userAvatarTable.updatedAt,
      })
      .from(userAvatarTable)
      .where(eq(userAvatarTable.id, id))
      .limit(1),
  );

  return avatar ?? null;
});

/** Promise boundary (same signature as before the migration). */
const getAvatar = (id: string) => Effect.runPromise(getAvatarEffect(id));

export async function getUserAvatarHandler(
  request: Request,
  params: Record<string, string>,
) {
  const validated = await validateParams(avatarParamsSchema, params);
  if (validated instanceof Response) return validated;
  const { id } = validated;
  const avatar = await getAvatar(id);

  if (!avatar) {
    throw new HTTPException(404, { message: "Avatar not found" });
  }

  const etag = `"${avatar.id}"`;
  if (request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag } });
  }

  return new Response(new Uint8Array(avatar.data) as BodyInit, {
    headers: {
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Length": avatar.size.toString(),
      "Content-Type": avatar.mimeType,
      "X-Content-Type-Options": "nosniff",
      ETag: etag,
      "Last-Modified": avatar.updatedAt.toUTCString(),
    },
  });
}

export default getAvatar;
