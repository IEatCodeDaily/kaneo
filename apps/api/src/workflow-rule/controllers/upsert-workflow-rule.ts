import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { columnTable, workflowRuleTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  WorkflowRuleOperationError,
  WorkflowRuleValidationError,
} from "../errors";

export const upsertWorkflowRuleEffect = Effect.fn("workflowRule.upsert")(
  function* ({
    boardId,
    integrationType,
    eventType,
    columnId,
  }: {
    boardId: string;
    integrationType: string;
    eventType: string;
    columnId: string;
  }) {
    const database = yield* Database;

    const targetColumn = yield* database.query((db) =>
      db.query.columnTable.findFirst({
        where: and(
          eq(columnTable.id, columnId),
          eq(columnTable.boardId, boardId),
        ),
      }),
    );

    if (!targetColumn) {
      return yield* new WorkflowRuleValidationError({
        message: "Column does not belong to the provided board",
      });
    }

    const existing = yield* database.query((db) =>
      db.query.workflowRuleTable.findFirst({
        where: and(
          eq(workflowRuleTable.boardId, boardId),
          eq(workflowRuleTable.integrationType, integrationType),
          eq(workflowRuleTable.eventType, eventType),
        ),
      }),
    );

    if (existing) {
      const [updated] = yield* database.query((db) =>
        db
          .update(workflowRuleTable)
          .set({ columnId })
          .where(eq(workflowRuleTable.id, existing.id))
          .returning(),
      );

      if (!updated) {
        return yield* new WorkflowRuleOperationError({
          message: "Failed to update workflow rule",
        });
      }

      return updated;
    }

    const [created] = yield* database.query((db) =>
      db
        .insert(workflowRuleTable)
        .values({
          boardId,
          integrationType,
          eventType,
          columnId,
        })
        .returning(),
    );

    if (!created) {
      return yield* new WorkflowRuleOperationError({
        message: "Failed to create workflow rule",
      });
    }

    return created;
  },
);

/** Promise boundary (same signature as before the migration). */
const upsertWorkflowRule = (input: {
  boardId: string;
  integrationType: string;
  eventType: string;
  columnId: string;
}) => Effect.runPromise(upsertWorkflowRuleEffect(input));

export default upsertWorkflowRule;
