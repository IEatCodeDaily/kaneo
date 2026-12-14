import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { initiativeTable } from "../../database/schema";
import { Database } from "../../database/service";
import { getResourcePrivilege, privilegeAllows } from "../../resource-access";
import { InitiativeConflictError, InitiativeNotFoundError } from "../errors";

/**
 * Loads the initiative row and proves the viewer holds `required` on it.
 * Every initiative route guards through here, so the 404 face is uniform:
 * a missing row and a privilege miss are indistinguishable to the caller.
 */
export const guardEffect = Effect.fn("initiative.guard")(function* (
  organizationId: string,
  userId: string,
  id: string,
  required: "view" | "edit" | "manage",
  allowArchived = false,
) {
  const database = yield* Database;
  const [row] = yield* database.query((db) =>
    db
      .select()
      .from(initiativeTable)
      .where(
        and(
          eq(initiativeTable.organizationId, organizationId),
          eq(initiativeTable.id, id),
        ),
      ),
  );
  if (!row) {
    return yield* new InitiativeNotFoundError({
      message: "Initiative not found",
    });
  }
  const privilege = yield* Effect.promise(() =>
    getResourcePrivilege({
      organizationId,
      userId,
      resourceType: "initiative",
      resourceId: id,
    }),
  );
  if (!privilegeAllows(privilege, required)) {
    return yield* new InitiativeNotFoundError({
      message: "Initiative not found",
    });
  }
  if (row.archivedAt && required !== "view" && !allowArchived) {
    return yield* new InitiativeConflictError({
      message: "Restore the initiative before editing it",
    });
  }
  return { row, privilege };
});

/** Promise boundary (same signature as before the migration). */
export const guard = (
  organizationId: string,
  userId: string,
  id: string,
  required: "view" | "edit" | "manage",
  allowArchived = false,
) =>
  Effect.runPromise(
    guardEffect(organizationId, userId, id, required, allowArchived),
  );
