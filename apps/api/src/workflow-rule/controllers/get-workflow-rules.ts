import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import { columnTable, workflowRuleTable } from "../../database/schema";

export const getWorkflowRulesEffect = Effect.fn("workflowRule.list")(
  function* (boardId: string) {
    const database = yield* Database;

    const rules = yield* database.query((db) =>
      db
        .select({
          id: workflowRuleTable.id,
          boardId: workflowRuleTable.boardId,
          integrationType: workflowRuleTable.integrationType,
          eventType: workflowRuleTable.eventType,
          columnId: workflowRuleTable.columnId,
          columnName: columnTable.name,
          columnSlug: columnTable.slug,
          createdAt: workflowRuleTable.createdAt,
          updatedAt: workflowRuleTable.updatedAt,
        })
        .from(workflowRuleTable)
        .leftJoin(columnTable, eq(workflowRuleTable.columnId, columnTable.id))
        .where(eq(workflowRuleTable.boardId, boardId)),
    );

    return rules;
  },
);

/** Promise boundary (same signature as before the migration). */
const getWorkflowRules = (boardId: string) =>
  Effect.runPromise(getWorkflowRulesEffect(boardId));

export default getWorkflowRules;
