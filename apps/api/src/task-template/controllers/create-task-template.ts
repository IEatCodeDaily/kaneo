import { Effect } from "effect";
import { taskTemplateTable } from "../../database/schema";
import { Database } from "../../database/service";

export const createTaskTemplateEffect = Effect.fn("taskTemplate.create")(
  function* (organizationId: string, input: { name: string; data: unknown }) {
    const database = yield* Database;

    const [created] = yield* database.query((db) =>
      db
        .insert(taskTemplateTable)
        .values({
          organizationId,
          ...input,
        } as typeof taskTemplateTable.$inferInsert)
        .returning(),
    );

    return created;
  },
);

/** Promise boundary (same signature as before the migration). */
const createTaskTemplate = (
  organizationId: string,
  input: { name: string; data: unknown },
) => Effect.runPromise(createTaskTemplateEffect(organizationId, input));

export { createTaskTemplate };
