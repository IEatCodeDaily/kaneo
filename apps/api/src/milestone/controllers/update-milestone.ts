import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";
import { milestoneTable } from "../../database/schema";
import { Database } from "../../database/service";
import { MilestoneConflictError, MilestoneNotFoundError } from "../errors";

export const updateMilestoneEffect = Effect.fn("milestone.update")(function* (
  boardId: string,
  id: string,
  updates: {
    name?: string;
    description?: string | null;
    dueDate?: string | null;
    status?: string;
    position?: number;
  },
) {
  const database = yield* Database;

  const [existing] = yield* database.query((db) =>
    db
      .select()
      .from(milestoneTable)
      .where(
        and(eq(milestoneTable.id, id), eq(milestoneTable.boardId, boardId)),
      )
      .limit(1),
  );

  if (!existing) {
    return yield* new MilestoneNotFoundError({
      message: "Milestone not found",
    });
  }

  const nextName = updates.name;
  if (nextName !== undefined && nextName !== existing.name) {
    const duplicate = yield* database.query((db) =>
      db
        .select({ id: milestoneTable.id })
        .from(milestoneTable)
        .where(
          and(
            eq(milestoneTable.boardId, boardId),
            eq(milestoneTable.name, nextName),
            ne(milestoneTable.id, id),
          ),
        )
        .limit(1),
    );

    if (duplicate.length > 0) {
      return yield* new MilestoneConflictError({
        message: "A milestone with this name already exists on this board",
      });
    }
  }

  const nextStatus = updates.status ?? existing.status;

  const [milestone] = yield* database.query((db) =>
    db
      .update(milestoneTable)
      .set({
        ...(updates.name !== undefined ? { name: updates.name } : {}),
        ...(updates.description !== undefined
          ? { description: updates.description }
          : {}),
        ...(updates.dueDate !== undefined
          ? { dueDate: updates.dueDate ? new Date(updates.dueDate) : null }
          : {}),
        ...(updates.status !== undefined ? { status: updates.status } : {}),
        ...(updates.position !== undefined
          ? { position: updates.position }
          : {}),
        completedAt:
          nextStatus === "completed"
            ? (existing.completedAt ?? new Date())
            : null,
      })
      .where(
        and(eq(milestoneTable.id, id), eq(milestoneTable.boardId, boardId)),
      )
      .returning(),
  );

  if (!milestone) {
    return yield* new MilestoneNotFoundError({
      message: "Milestone not found",
    });
  }

  return milestone;
});

/** Promise boundary (same signature as before the migration). */
const updateMilestone = (
  boardId: string,
  id: string,
  updates: {
    name?: string;
    description?: string | null;
    dueDate?: string | null;
    status?: string;
    position?: number;
  },
) => Effect.runPromise(updateMilestoneEffect(boardId, id, updates));

export default updateMilestone;
