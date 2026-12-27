import { and, asc, eq, inArray, max } from "drizzle-orm";
import { Effect } from "effect";
import type { DatabaseInstance } from "../../database";
import {
  assetTable,
  boardTable,
  columnTable,
  projectTicketTable,
  taskReminderSentTable,
  taskTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";
import { getProjectTicketMemberships } from "../../project/publish-project-ticket-updates";
import { UNASSIGNED_REMINDER } from "../../scheduler/reminder-timing";
import {
  BoardNotFoundError,
  TaskNotFoundError,
  TaskOperationError,
  TaskValidationError,
} from "../errors";
import { claimTaskNumbersIn } from "./claim-task-numbers";

type Membership = Awaited<
  ReturnType<typeof getProjectTicketMemberships>
>[number];

/** The drizzle tx face handed to code running inside db.transaction. */
type Tx = Parameters<Parameters<DatabaseInstance["transaction"]>[0]>[0];

function isSameProjectMove(
  sourceProjectId: string,
  destinationBoardId: string,
) {
  return sourceProjectId === destinationBoardId;
}

/** Raw tx face of the position lookup (runs inside the drizzle transaction). */
async function getNextTaskPositionRaw(
  dbOrTx: Tx,
  boardId: string,
  status: string,
  columnId: string,
) {
  const [maxPositionResult] = await dbOrTx
    .select({ maxPosition: max(taskTable.position) })
    .from(taskTable)
    .where(
      and(
        eq(taskTable.boardId, boardId),
        eq(taskTable.status, status),
        eq(taskTable.columnId, columnId),
      ),
    );

  return (maxPositionResult?.maxPosition ?? 0) + 1;
}

const resolveDestinationStatusEffect = Effect.fn(
  "task.resolveDestinationStatus",
)(function* (
  destinationBoardId: string,
  currentStatus: string,
  requestedStatus?: string,
) {
  const database = yield* Database;
  const destinationColumns = yield* database.query((db) =>
    db
      .select({
        id: columnTable.id,
        slug: columnTable.slug,
        position: columnTable.position,
      })
      .from(columnTable)
      .where(eq(columnTable.boardId, destinationBoardId))
      .orderBy(asc(columnTable.position)),
  );

  if (destinationColumns.length === 0) {
    return yield* new TaskValidationError({
      message: "Destination project does not have a workflow",
    });
  }

  const requestedColumn = requestedStatus
    ? destinationColumns.find((column) => column.slug === requestedStatus)
    : null;

  if (requestedStatus && !requestedColumn) {
    return yield* new TaskValidationError({
      message: "Selected status is not valid for the destination project",
    });
  }

  const matchingCurrentColumn = destinationColumns.find(
    (column) => column.slug === currentStatus,
  );

  return requestedColumn ?? matchingCurrentColumn ?? destinationColumns[0];
});

export const moveTaskEffect = Effect.fn("task.moveTask")(function* ({
  taskId,
  destinationBoardId,
  destinationStatus,
  currentUserId,
}: {
  taskId: string;
  destinationBoardId: string;
  destinationStatus?: string;
  currentUserId: string;
}) {
  const database = yield* Database;
  const existingTask = yield* database.query((db) =>
    db.query.taskTable.findFirst({
      where: eq(taskTable.id, taskId),
    }),
  );

  if (!existingTask) {
    return yield* new TaskNotFoundError({ message: "Task not found" });
  }

  if (isSameProjectMove(existingTask.boardId, destinationBoardId)) {
    return yield* new TaskValidationError({
      message: "Task is already in that project",
    });
  }

  const [sourceProject, destinationProject] = yield* Effect.all([
    database.query((db) =>
      db.query.boardTable.findFirst({
        where: eq(boardTable.id, existingTask.boardId),
      }),
    ),
    database.query((db) =>
      db.query.boardTable.findFirst({
        where: eq(boardTable.id, destinationBoardId),
      }),
    ),
  ]);

  if (!sourceProject || !destinationProject) {
    return yield* new BoardNotFoundError({ message: "Board not found" });
  }

  // Capture memberships before the move. Cross-organization moves remove the
  // membership atomically instead of leaving an invalid cross-org relation;
  // same-org moves keep the membership but change its board identity.
  const memberships: Membership[] = yield* Effect.promise(() =>
    Promise.resolve(getProjectTicketMemberships(taskId)),
  );

  const resolvedColumn = yield* resolveDestinationStatusEffect(
    destinationBoardId,
    existingTask.status,
    destinationStatus,
  );

  // Failed-flag pattern: a typed error thrown through the tx callback would
  // abort the transaction and surface as a DatabaseError (see update-task-title).
  let failed = false;
  const movedTask = yield* database.query((db) =>
    db.transaction(async (tx) => {
      const [nextTaskNumber, nextPosition] = await Promise.all([
        claimTaskNumbersIn(tx, destinationBoardId, 1),
        getNextTaskPositionRaw(
          tx,
          destinationBoardId,
          resolvedColumn.slug,
          resolvedColumn.id,
        ),
      ]);

      if (nextTaskNumber === null) {
        failed = true;
        return null;
      }

      const [updatedTask] = await tx
        .update(taskTable)
        .set({
          boardId: destinationBoardId,
          status: resolvedColumn.slug,
          columnId: resolvedColumn.id,
          number: nextTaskNumber,
          position: nextPosition,
        })
        .where(eq(taskTable.id, taskId))
        .returning();

      if (!updatedTask) {
        failed = true;
        return null;
      }

      // Another owner has not heard yet that nobody has this ticket.
      if (
        sourceProject.organizationId !== destinationProject.organizationId ||
        sourceProject.ownerId !== destinationProject.ownerId ||
        sourceProject.ownerTeamId !== destinationProject.ownerTeamId
      )
        await tx
          .delete(taskReminderSentTable)
          .where(
            and(
              eq(taskReminderSentTable.taskId, taskId),
              eq(taskReminderSentTable.reminderType, UNASSIGNED_REMINDER),
            ),
          );

      await tx
        .update(assetTable)
        .set({ boardId: destinationBoardId })
        .where(eq(assetTable.taskId, taskId));

      const crossOrgProjectIds = memberships
        .filter(
          (membership) =>
            membership.organizationId !== destinationProject.organizationId,
        )
        .map((membership) => membership.projectId);
      if (crossOrgProjectIds.length > 0) {
        await tx
          .delete(projectTicketTable)
          .where(
            and(
              eq(projectTicketTable.taskId, taskId),
              inArray(projectTicketTable.projectId, crossOrgProjectIds),
            ),
          );
      }

      return updatedTask;
    }),
  );

  if (failed) {
    return yield* new TaskOperationError({ message: "Failed to move task" });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("task.moved", {
        taskId,
        type: "moved",
        userId: currentUserId,
        fromProjectId: sourceProject.id,
        fromProjectName: sourceProject.name,
        toProjectId: destinationProject.id,
        toProjectName: destinationProject.name,
        oldStatus: existingTask.status,
        newStatus: resolvedColumn.slug,
      }),
    ),
  );

  // Refresh every Project that scoped the moved ticket (same-org board change
  // or cross-org membership removal both change the visible set).
  for (const membership of memberships) {
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("project.updated", {
          organizationId: membership.organizationId,
          projectId: membership.projectId,
        }),
      ),
    );
  }

  return {
    task: movedTask,
    sourceProjectId: sourceProject.id,
    destinationBoardId: destinationProject.id,
  };
});

/** Promise boundary (same signature as before the migration). */
const moveTask = (input: {
  taskId: string;
  destinationBoardId: string;
  destinationStatus?: string;
  currentUserId: string;
}) => Effect.runPromise(moveTaskEffect(input));

export default moveTask;
