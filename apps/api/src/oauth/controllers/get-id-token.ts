import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { schema } from "../../database";
import { Database } from "../../database/service";

export const getIdTokenEffect = Effect.fn("oauth.getIdToken")(function* (
  userId: string,
) {
  const database = yield* Database;
  const [account] = yield* database.query((db) =>
    db
      .select({ idToken: schema.accountTable.idToken })
      .from(schema.accountTable)
      .where(
        and(
          eq(schema.accountTable.userId, userId),
          eq(schema.accountTable.providerId, "custom"),
        ),
      )
      .limit(1),
  );

  return { idToken: account?.idToken ?? null };
});

/** Promise boundary (same signature as before the migration). */
const getIdToken = (userId: string) =>
  Effect.runPromise(getIdTokenEffect(userId));

export default getIdToken;
