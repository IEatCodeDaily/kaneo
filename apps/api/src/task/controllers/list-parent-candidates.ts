import { and, asc, eq, isNull } from "drizzle-orm";
import db from "../../database";
import { boardTable, taskTable } from "../../database/schema";

/**
 * Candidate parents for task relations, scoped to one organization
 * (extracted verbatim from the task group's hono face — F2-final wave A6,
 * KFL-438: the route carried an inline DB query that the Effect face must
 * replay through the same code).
 */
export async function listParentCandidates(organizationId: string) {
  return db
    .select({
      id: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      boardId: boardTable.id,
      boardName: boardTable.name,
      boardSlug: boardTable.slug,
    })
    .from(taskTable)
    .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
    .where(
      and(
        eq(boardTable.organizationId, organizationId),
        isNull(taskTable.deletedAt),
      ),
    )
    .orderBy(asc(boardTable.name), asc(taskTable.number));
}
