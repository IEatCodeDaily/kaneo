import { eq } from "drizzle-orm";
import { Effect } from "effect";
import type { Context } from "../context";
import { userTable } from "../database/schema";
import { Database } from "../database/service";

export const isInstanceAdminEffect = Effect.fn("isInstanceAdmin")(function* (
  c: Context,
) {
  const user = c.get("user") as { role?: string | null } | null | undefined;
  if (user?.role) {
    return user.role === "admin";
  }

  const userId = c.get("userId");
  if (!userId) return false;

  const database = yield* Database;
  const [row] = yield* database.query((db) =>
    db
      .select({ role: userTable.role })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1),
  );

  return row?.role === "admin";
});

/** Promise boundary for unmigrated callers (same signature as before). */
export async function isInstanceAdmin(c: Context): Promise<boolean> {
  return Effect.runPromise(isInstanceAdminEffect(c));
}
