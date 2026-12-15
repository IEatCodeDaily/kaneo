import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { schema } from "../../database";
import { Database } from "../../database/service";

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

export default getTeamAvatar;
