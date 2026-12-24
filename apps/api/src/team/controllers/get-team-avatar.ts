import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { HTTPException } from "../../http-exception";
import * as v from "valibot";
import { schema } from "../../database";
import { Database } from "../../database/service";
import { validateParams } from "../../effect/http/wire";

export const teamAvatarParamsSchema = v.object({ id: v.string() });

export const getTeamAvatarEffect = Effect.fn("team.getAvatar")(function* (
  id: string,
) {
  const database = yield* Database;
  const [avatar] = yield* database.query((db) =>
    db
      .select({
        id: schema.teamAvatarTable.id,
        mimeType: schema.teamAvatarTable.mimeType,
        size: schema.teamAvatarTable.size,
        data: schema.teamAvatarTable.data,
        updatedAt: schema.teamAvatarTable.updatedAt,
      })
      .from(schema.teamAvatarTable)
      .where(eq(schema.teamAvatarTable.id, id))
      .limit(1),
  );

  return avatar ?? null;
});

/** Promise boundary (same signature as before the migration). */
const getTeamAvatar = (id: string) =>
  Effect.runPromise(getTeamAvatarEffect(id));

export async function getTeamAvatarHandler(
  request: Request,
  params: Record<string, string>,
) {
  const validated = await validateParams(teamAvatarParamsSchema, params);
  if (validated instanceof Response) return validated;
  const { id } = validated;
  const avatar = await getTeamAvatar(id);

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

export default getTeamAvatar;
