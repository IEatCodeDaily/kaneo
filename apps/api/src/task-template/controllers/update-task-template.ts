import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { taskTemplateTable } from "../../database/schema";

export const updateTaskTemplateEffect = Effect.fn("taskTemplate.update")(
  function* (
    organizationId: string,
    id: string,
    input: { name: string; data: unknown },
  ) {
    const database = yield* Database;

    const [updated] = yield* database.query((db) =>
      db
        .update(taskTemplateTable)
        .set(input)
        .where(
          and(
            eq(taskTemplateTable.id, id),
            eq(taskTemplateTable.organizationId, organizationId),
          ),
        )
        .returning(),
    );

    return updated;
  },
);

/** Promise boundary (same signature as before the migration). */
const updateTaskTemplate = (
  organizationId: string,
  id: string,
  input: { name: string; data: unknown },
) => Effect.runPromise(updateTaskTemplateEffect(organizationId, id, input));

export { updateTaskTemplate };
