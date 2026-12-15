import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { userAvatarTable } from "../../database/schema";
import { Database } from "../../database/service";

export const deleteAvatarEffect = Effect.fn("user.deleteAvatar")(function* (
  userId: string,
) {
  const database = yield* Database;
  const deleted = yield* database.query((db) =>
    db
      .delete(userAvatarTable)
      .where(eq(userAvatarTable.userId, userId))
      .returning({ id: userAvatarTable.id }),
  );

  return { deleted: deleted.length > 0 };
});

/** Promise boundary (same signature as before the migration). */
const deleteAvatar = (userId: string) =>
  Effect.runPromise(deleteAvatarEffect(userId));

export default deleteAvatar;
