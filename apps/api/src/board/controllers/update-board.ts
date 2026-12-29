import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  boardTable,
  organizationMemberTable,
  teamTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import { BoardNotFoundError, BoardValidationError } from "../errors";

/**
 * One person or one team of this organization, or neither. Undefined when the
 * caller sent nothing. Naming one kind replaces the other; a null alone clears
 * only its own kind.
 */
const checkPrincipal = Effect.fn("board.checkPrincipal")(function* (
  organizationId: string,
  current: { userId: string | null; teamId: string | null },
  userId?: string | null,
  teamId?: string | null,
) {
  if (userId === undefined && teamId === undefined) return undefined;
  if (userId && teamId) {
    return yield* new BoardValidationError({
      message: "Pick one person or one team, not both",
    });
  }
  const database = yield* Database;
  if (userId || teamId) {
    const [found] = yield* database.query((db) =>
      userId
        ? db
            .select({ id: organizationMemberTable.userId })
            .from(organizationMemberTable)
            .where(
              and(
                eq(organizationMemberTable.organizationId, organizationId),
                eq(organizationMemberTable.userId, userId),
              ),
            )
            .limit(1)
        : db
            .select({ id: teamTable.id })
            .from(teamTable)
            .where(
              and(
                eq(teamTable.organizationId, organizationId),
                eq(teamTable.id, teamId ?? ""),
              ),
            )
            .limit(1),
    );
    if (!found) {
      return yield* new BoardValidationError({
        message: "That person or team is not in this organization",
      });
    }
  }
  return {
    userId: userId || (userId === undefined && !teamId ? current.userId : null),
    teamId: teamId || (teamId === undefined && !userId ? current.teamId : null),
  };
});

export const updateBoardEffect = Effect.fn("board.updateBoard")(function* (
  id: string,
  name: string,
  icon: string,
  slug: string,
  description: string,
  isPublic: boolean,
  organizationId: string,
  subtaskDepthLimit?: number,
  defaultAssigneeId?: string | null,
  defaultAssigneeTeamId?: string | null,
  ownerId?: string | null,
  ownerTeamId?: string | null,
) {
  const database = yield* Database;

  const [existingBoard] = yield* database.query((db) =>
    db
      .select()
      .from(boardTable)
      .where(
        and(
          eq(boardTable.id, id),
          eq(boardTable.organizationId, organizationId),
        ),
      ),
  );

  if (!existingBoard) {
    return yield* new BoardNotFoundError({
      message:
        "Board doesn't exist or doesn't belong to the specified organization",
    });
  }

  const assignee = yield* checkPrincipal(
    organizationId,
    {
      userId: existingBoard.defaultAssigneeId,
      teamId: existingBoard.defaultAssigneeTeamId,
    },
    defaultAssigneeId,
    defaultAssigneeTeamId,
  );
  if (
    assignee &&
    !assignee.userId &&
    !assignee.teamId &&
    (existingBoard.defaultAssigneeId || existingBoard.defaultAssigneeTeamId)
  ) {
    return yield* new BoardValidationError({
      message: "A board needs a default assignee",
    });
  }
  const owner = yield* checkPrincipal(
    organizationId,
    { userId: existingBoard.ownerId, teamId: existingBoard.ownerTeamId },
    ownerId,
    ownerTeamId,
  );

  const [updatedOrganization] = yield* database.query((db) =>
    db
      .update(boardTable)
      .set({
        name,
        icon,
        slug,
        description,
        isPublic,
        ...(subtaskDepthLimit === undefined ? {} : { subtaskDepthLimit }),
        ...(assignee && {
          defaultAssigneeId: assignee.userId,
          defaultAssigneeTeamId: assignee.teamId,
        }),
        ...(owner && { ownerId: owner.userId, ownerTeamId: owner.teamId }),
      })
      .where(eq(boardTable.id, id))
      .returning(),
  );

  return updatedOrganization;
});

/** Promise boundary (same signature as before the migration). */
const updateBoard = (
  id: string,
  name: string,
  icon: string,
  slug: string,
  description: string,
  isPublic: boolean,
  organizationId: string,
  subtaskDepthLimit?: number,
  defaultAssigneeId?: string | null,
  defaultAssigneeTeamId?: string | null,
  ownerId?: string | null,
  ownerTeamId?: string | null,
) =>
  Effect.runPromise(
    updateBoardEffect(
      id,
      name,
      icon,
      slug,
      description,
      isPublic,
      organizationId,
      subtaskDepthLimit,
      defaultAssigneeId,
      defaultAssigneeTeamId,
      ownerId,
      ownerTeamId,
    ),
  );

export default updateBoard;
