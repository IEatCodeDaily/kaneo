import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { taskTemplateTable } from "../../database/schema";
import { Database } from "../../database/service";

export const deleteTaskTemplateEffect = Effect.fn("taskTemplate.delete")(
  function* (organizationId: string, id: string) {
    const database = yield* Database;

    const [deleted] = yield* database.query((db) =>
      db
        .delete(taskTemplateTable)
        .where(
          and(
            eq(taskTemplateTable.id, id),
            eq(taskTemplateTable.organizationId, organizationId),
          ),
        )
        .returning(),
    );

    return deleted;
  },
);

/** Promise boundary (same signature as before the migration). */
const deleteTaskTemplate = (organizationId: string, id: string) =>
  Effect.runPromise(deleteTaskTemplateEffect(organizationId, id));

export { deleteTaskTemplate };
