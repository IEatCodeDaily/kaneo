import { and, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import {
  boardTable,
  organizationMemberTable,
  teamTable,
} from "../database/schema";
import { Database } from "../database/service";

/**
 * Who gets a new ticket on this board when nobody was picked (KFL-447): the
 * default assignee, else the board's owner. A person who left the organization
 * is passed over. Every path that creates a ticket goes through here.
 */
export const getBoardAssigneeEffect = Effect.fn("board.getBoardAssignee")(
  function* (boardId: string) {
    const database = yield* Database;
    const assignee = alias(organizationMemberTable, "default_member");
    const owner = alias(organizationMemberTable, "owner_member");
    const [board] = yield* database.query((db) =>
      db
        .select({
          userId: assignee.userId,
          teamId: teamTable.id,
          ownerId: owner.userId,
          ownerTeamId: boardTable.ownerTeamId,
        })
        .from(boardTable)
        .leftJoin(
          assignee,
          and(
            eq(assignee.organizationId, boardTable.organizationId),
            eq(assignee.userId, boardTable.defaultAssigneeId),
          ),
        )
        .leftJoin(
          teamTable,
          and(
            eq(teamTable.organizationId, boardTable.organizationId),
            eq(teamTable.id, boardTable.defaultAssigneeTeamId),
          ),
        )
        .leftJoin(
          owner,
          and(
            eq(owner.organizationId, boardTable.organizationId),
            eq(owner.userId, boardTable.ownerId),
          ),
        )
        .where(eq(boardTable.id, boardId))
        .limit(1),
    );
    // A ticket has one assignee, so a person wins over a team.
    if (board?.userId) return { userId: board.userId, teamId: null };
    if (board?.teamId) return { userId: null, teamId: board.teamId };
    if (board?.ownerId) return { userId: board.ownerId, teamId: null };
    return { userId: null, teamId: board?.ownerTeamId ?? null };
  },
);

/** Promise boundary for callers outside Effect. */
export const getBoardAssignee = (boardId: string) =>
  Effect.runPromise(getBoardAssigneeEffect(boardId));
