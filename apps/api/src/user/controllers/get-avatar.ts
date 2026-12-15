import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { userAvatarTable } from "../../database/schema";
import { Database } from "../../database/service";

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

export default getAvatar;
