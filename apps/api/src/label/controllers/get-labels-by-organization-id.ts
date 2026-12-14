import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { labelTable } from "../../database/schema";
import { Database } from "../../database/service";

export const getLabelsByOrganizationIdEffect = Effect.fn(
  "label.getLabelsByOrganizationId",
)(function* (organizationId: string) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db
      .select()
      .from(labelTable)
      .where(eq(labelTable.organizationId, organizationId)),
  );
});

/** Promise boundary (same signature as before the migration). */
const getLabelsByOrganizationId = (organizationId: string) =>
  Effect.runPromise(getLabelsByOrganizationIdEffect(organizationId));

export default getLabelsByOrganizationId;
