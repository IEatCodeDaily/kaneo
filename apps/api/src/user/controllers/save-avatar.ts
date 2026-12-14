import { createId } from "@paralleldrive/cuid2";
import { Effect } from "effect";
import { userAvatarTable } from "../../database/schema";
import { Database } from "../../database/service";
import { buildAvatarUrl, decodeAvatarUploadEffect } from "../avatar";
import { UserAvatarStoreError } from "../errors";

export const saveAvatarEffect = Effect.fn("user.saveAvatar")(function* ({
  userId,
  contentType,
  data,
}: {
  userId: string;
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
      .insert(userAvatarTable)
      .values({
        userId,
        mimeType,
        size: bytes.length,
        data: bytes,
      })
      .onConflictDoUpdate({
        target: userAvatarTable.userId,
        set: {
          id: createId(),
          mimeType,
          size: bytes.length,
          data: bytes,
          updatedAt: new Date(),
        },
      })
      .returning({ id: userAvatarTable.id }),
  );

  if (!saved) {
    return yield* new UserAvatarStoreError({
      message: "Failed to store avatar",
    });
  }

  return { id: saved.id, url: buildAvatarUrl(saved.id), size: bytes.length };
});

/** Promise boundary (same signature as before the migration). */
const saveAvatar = (args: {
  userId: string;
  contentType: string;
  data: string;
}) => Effect.runPromise(saveAvatarEffect(args));

export default saveAvatar;
