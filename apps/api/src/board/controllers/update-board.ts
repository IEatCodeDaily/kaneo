import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { boardTable } from "../../database/schema";
import { Database } from "../../database/service";
import { BoardNotFoundError } from "../errors";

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

  const isBoardExisting = Boolean(existingBoard);

  if (!isBoardExisting) {
    return yield* new BoardNotFoundError({
      message:
        "Board doesn't exist or doesn't belong to the specified organization",
    });
  }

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
        ...(defaultAssigneeId === undefined ? {} : { defaultAssigneeId }),
        ...(defaultAssigneeTeamId === undefined
          ? {}
          : { defaultAssigneeTeamId }),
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
    ),
  );

export default updateBoard;
