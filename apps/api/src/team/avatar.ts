import { createId } from "@paralleldrive/cuid2";
import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { schema } from "../database";
import { Database } from "../database/service";
import { decodeAvatarUploadEffect, MAX_AVATAR_BYTES } from "../user/avatar";

export { MAX_AVATAR_BYTES };

export function buildTeamAvatarUrl(id: string) {
  return `/api/team/avatar/${id}`;
}

export const saveTeamAvatarEffect = Effect.fn("team.saveAvatar")(function* ({
  teamId,
  contentType,
  data,
}: {
  teamId: string;
  contentType: string;
  data: string;
}) {
  const { mimeType, bytes } = yield* decodeAvatarUploadEffect({
    contentType,
    data,
  });

  const database = yield* Database;
  const [saved] = yield* database.query((db) =>
    db
      .insert(schema.teamAvatarTable)
      .values({
        teamId,
        mimeType,
        size: bytes.length,
        data: bytes,
      })
      .onConflictDoUpdate({
        target: schema.teamAvatarTable.teamId,
        set: {
          id: createId(),
          mimeType,
          size: bytes.length,
          data: bytes,
          updatedAt: new Date(),
        },
      })
      .returning({ id: schema.teamAvatarTable.id }),
  );

  // The crash survives (empty RETURNING can't happen on Postgres) but the
  // face shifts 400→500: the TypeError is now a defect reaching runRoute
  // instead of the route's 400 catch (review F5).
  const url = buildTeamAvatarUrl((saved as { id: string }).id);
  yield* database.query((db) =>
    db
      .update(schema.teamTable)
      .set({ image: url })
      .where(eq(schema.teamTable.id, teamId)),
  );

  const savedId = (saved as { id: string }).id;
  return { id: savedId, url, size: bytes.length };
});

/** Promise boundary (same signature as before the migration). */
export const saveTeamAvatar = (args: {
  teamId: string;
  contentType: string;
  data: string;
}) => Effect.runPromise(saveTeamAvatarEffect(args));

export const getTeamAvatarEffect = Effect.fn("team.getAvatar")(function* (
  id: string,
) {
  const database = yield* Database;
  const [avatar] = yield* database.query((db) =>
    db
      .select({
        id: schema.teamAvatarTable.id,
        mimeType: schema.teamAvatarTable.mimeType,
        size: schema.teamAvatarTable.size,
        data: schema.teamAvatarTable.data,
        updatedAt: schema.teamAvatarTable.updatedAt,
      })
      .from(schema.teamAvatarTable)
      .where(eq(schema.teamAvatarTable.id, id))
      .limit(1),
  );

  return avatar ?? null;
});

/** Promise boundary (same signature as before the migration). */
export const getTeamAvatar = (id: string) =>
  Effect.runPromise(getTeamAvatarEffect(id));

export const deleteTeamAvatarEffect = Effect.fn("team.deleteAvatar")(function* (
  id: string,
) {
  const database = yield* Database;
  const [deleted] = yield* database.query((db) =>
    db
      .delete(schema.teamAvatarTable)
      .where(eq(schema.teamAvatarTable.id, id))
      .returning({ teamId: schema.teamAvatarTable.teamId }),
  );

  if (deleted) {
    yield* database.query((db) =>
      db
        .update(schema.teamTable)
        .set({ image: null })
        .where(eq(schema.teamTable.id, deleted.teamId)),
    );
  }

  return { deleted: Boolean(deleted) };
});

/** Promise boundary (same signature as before the migration). */
export const deleteTeamAvatar = (id: string) =>
  Effect.runPromise(deleteTeamAvatarEffect(id));
