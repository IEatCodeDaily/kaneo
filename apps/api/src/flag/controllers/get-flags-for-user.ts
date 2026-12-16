import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  flagTypeTable,
  taskFlagTable,
  taskTable,
  teamTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { getEffectiveTeamIdsForUser } from "../../team/effective-membership";

/**
 * Active flags aimed at the current user, either directly (targetUserId) or
 * via one of their teams (targetTeamId). Resolved flags are excluded.
 *
 * Note: boards belong directly to an organization in this schema — there is no
 * intermediate project table — so org scoping reads `board.organizationId`.
 */
export const getFlagsForUserEffect = Effect.fn("flag.listForUser")(function* (
  userId: string,
  organizationId?: string,
) {
  const database = yield* Database;
  /*
      Transitive: a flag targeting a parent team reaches sub-team members too.
      Effective ids resolve across organizations, so re-scope to the requested
      organization the same way the old direct-membership join did.
    */
  const effectiveIds = yield* Effect.promise(() =>
    Promise.resolve(getEffectiveTeamIdsForUser(userId)),
  );
  let teamIds = effectiveIds;
  if (organizationId && effectiveIds.length) {
    const scoped = yield* database.query((db) =>
      db
        .select({ id: teamTable.id })
        .from(teamTable)
        .where(
          and(
            inArray(teamTable.id, effectiveIds),
            eq(teamTable.organizationId, organizationId),
          ),
        ),
    );
    teamIds = scoped.map((team) => team.id);
  }

  const targetCondition = teamIds.length
    ? or(
        eq(taskFlagTable.targetUserId, userId),
        inArray(taskFlagTable.targetTeamId, teamIds),
      )
    : eq(taskFlagTable.targetUserId, userId);

  const conditions = [isNull(taskFlagTable.resolvedAt), targetCondition];

  if (organizationId) {
    conditions.push(eq(boardTable.organizationId, organizationId));
  }

  return yield* database.query((db) =>
    db
      .select({
        id: taskFlagTable.id,
        taskId: taskFlagTable.taskId,
        taskTitle: taskTable.title,
        taskNumber: taskTable.number,
        boardId: taskTable.boardId,
        boardName: boardTable.name,
        organizationId: boardTable.organizationId,
        flagTypeId: taskFlagTable.flagTypeId,
        flagTypeName: flagTypeTable.name,
        flagTypeColor: flagTypeTable.color,
        flagTypeIcon: flagTypeTable.icon,
        flaggedBy: taskFlagTable.flaggedBy,
        targetUserId: taskFlagTable.targetUserId,
        targetTeamId: taskFlagTable.targetTeamId,
        note: taskFlagTable.note,
        createdAt: taskFlagTable.createdAt,
      })
      .from(taskFlagTable)
      .innerJoin(taskTable, eq(taskFlagTable.taskId, taskTable.id))
      .innerJoin(boardTable, eq(taskTable.boardId, boardTable.id))
      .innerJoin(flagTypeTable, eq(taskFlagTable.flagTypeId, flagTypeTable.id))
      .where(and(...conditions))
      .orderBy(desc(taskFlagTable.createdAt)),
  );
});

/** Promise boundary for unmigrated callers (same signature as before). */
const getFlagsForUser = (userId: string, organizationId?: string) =>
  Effect.runPromise(getFlagsForUserEffect(userId, organizationId));

export default getFlagsForUser;
