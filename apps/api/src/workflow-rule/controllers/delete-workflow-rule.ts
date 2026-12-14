import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { workflowRuleTable } from "../../database/schema";
import { WorkflowRuleNotFoundError } from "../errors";

export const deleteWorkflowRuleEffect = Effect.fn("workflowRule.delete")(
  function* (id: string) {
    const database = yield* Database;

    const existing = yield* database.query((db) =>
      db.query.workflowRuleTable.findFirst({
        where: eq(workflowRuleTable.id, id),
      }),
    );

    if (!existing) {
      return yield* new WorkflowRuleNotFoundError({
        message: "Workflow rule not found",
      });
    }

    yield* database.query((db) =>
      db.delete(workflowRuleTable).where(eq(workflowRuleTable.id, id)),
    );

    return existing;
  },
);

/** Promise boundary (same signature as before the migration). */
const deleteWorkflowRule = (id: string) =>
  Effect.runPromise(deleteWorkflowRuleEffect(id));

export default deleteWorkflowRule;
