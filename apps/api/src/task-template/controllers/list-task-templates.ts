import { asc, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { taskTemplateTable } from "../../database/schema";

export const listTaskTemplatesEffect = Effect.fn("taskTemplate.list")(
  function* (organizationId: string) {
    const database = yield* Database;

    const templates = yield* database.query((db) =>
      db
        .select()
        .from(taskTemplateTable)
        .where(eq(taskTemplateTable.organizationId, organizationId))
        .orderBy(asc(taskTemplateTable.name)),
    );

    return templates;
  },
);

/** Promise boundary (same signature as before the migration). */
const listTaskTemplates = (organizationId: string) =>
  Effect.runPromise(listTaskTemplatesEffect(organizationId));

export { listTaskTemplates };
