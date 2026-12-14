import { and, eq, isNotNull } from "drizzle-orm";
import { Effect } from "effect";
import { labelTable } from "../../database/schema";
import { Database } from "../../database/service";
import { LabelNotFoundError } from "../errors";

export const updateLabelEffect = Effect.fn("label.updateLabel")(function* (
  id: string,
  name: string,
  color: string,
) {
  const database = yield* Database;

  // The 404 rides out as a result, not a throw: a typed error raised inside
  // the drizzle transaction callback would abort the transaction and surface
  // as a DatabaseError, losing the mapped status.
  let missing = false;

  const updatedLabel = yield* database.query((tx) =>
    tx.transaction(async () => {
      const label = await tx.query.labelTable.findFirst({
        where: (row, { eq: eqCol }) => eqCol(row.id, id),
      });

      if (!label) {
        missing = true;
        return null;
      }

      const [updated] = await tx
        .update(labelTable)
        .set({ name, color })
        .where(eq(labelTable.id, id))
        .returning();

      // If this is a organization-level label, cascade the changes to all
      // task-level copies so existing label assignments reflect the new color/name
      if (!label.taskId && label.organizationId) {
        await tx
          .update(labelTable)
          .set({ name, color })
          .where(
            and(
              eq(labelTable.organizationId, label.organizationId),
              eq(labelTable.name, label.name),
              isNotNull(labelTable.taskId),
            ),
          );
      }

      return updated;
    }),
  );

  if (missing) {
    return yield* new LabelNotFoundError({ message: "Label not found" });
  }

  return updatedLabel;
});

/** Promise boundary (same signature as before the migration). */
const updateLabel = (id: string, name: string, color: string) =>
  Effect.runPromise(updateLabelEffect(id, name, color));

export default updateLabel;
