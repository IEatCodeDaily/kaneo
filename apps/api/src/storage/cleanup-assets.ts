import { and, eq, inArray, like } from "drizzle-orm";
import { Effect, Result } from "effect";
import {
  activityTable,
  assetTable,
  commentTable,
  taskTable,
} from "../database/schema";
import { Database } from "../database/service";
import { deleteS3Object } from "./s3";

const ASSET_URL_PATTERN = /\/api\/asset\/([a-z0-9]+)/gi;

export function extractAssetIds(
  content: string | null | undefined,
): Set<string> {
  const ids = new Set<string>();
  if (!content) return ids;

  ASSET_URL_PATTERN.lastIndex = 0;
  for (
    let match = ASSET_URL_PATTERN.exec(content);
    match !== null;
    match = ASSET_URL_PATTERN.exec(content)
  ) {
    if (match[1]) ids.add(match[1]);
  }

  return ids;
}

export function contentReferencesAsset(
  content: string | null | undefined,
  assetId: string,
): boolean {
  return extractAssetIds(content).has(assetId);
}

export interface AssetCleanupScope {
  taskId: string;
}

/** Shared fan-out face: deletes every key concurrently, keeps every result. */
export const deleteS3KeysEffect = (
  keys: string[],
): Effect.Effect<Result.Result<void, unknown>[]> =>
  Effect.all(
    keys.map((key) =>
      Effect.result(
        Effect.tryPromise({
          try: () => deleteS3Object(key),
          catch: (cause) => cause,
        }),
      ),
    ),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((results) => {
      const failedDeletions = keys
        .map((key, index) => ({ key, result: results[index] }))
        .filter(
          (
            deletion,
          ): deletion is {
            key: string;
            result: Result.Result<void, unknown>;
          } =>
            deletion.result !== undefined && Result.isFailure(deletion.result),
        );

      if (failedDeletions.length > 0) {
        console.error(
          "Failed to delete S3 objects",
          failedDeletions.map(({ key, result }) => ({
            key,
            reason: Result.isFailure(result) ? result.failure : undefined,
          })),
        );
      }

      return results;
    }),
  );

/** Promise boundary for unmigrated callers (same signature as before). */
export async function deleteS3Keys(
  keys: string[],
): Promise<PromiseSettledResult<void>[]> {
  const results = await Effect.runPromise(deleteS3KeysEffect(keys));
  return results.map((result) =>
    Result.isSuccess(result)
      ? { status: "fulfilled", value: result.success }
      : { status: "rejected", reason: result.failure },
  );
}

const isAssetReferencedElsewhereEffect = Effect.fn(
  "storage.isAssetReferencedElsewhere",
)(function* (assetId: string, taskId: string) {
  const database = yield* Database;
  const pattern = `%/api/asset/${assetId}%`;

  const [taskRef] = yield* database.query((db) =>
    db
      .select({ description: taskTable.description })
      .from(taskTable)
      .where(
        and(eq(taskTable.id, taskId), like(taskTable.description, pattern)),
      )
      .limit(1),
  );

  if (contentReferencesAsset(taskRef?.description, assetId)) return true;

  const commentRefs = yield* database.query((db) =>
    db
      .select({ content: commentTable.content })
      .from(commentTable)
      .where(
        and(
          eq(commentTable.taskId, taskId),
          like(commentTable.content, pattern),
        ),
      ),
  );

  if (commentRefs.some((ref) => contentReferencesAsset(ref.content, assetId))) {
    return true;
  }

  const activityRefs = yield* database.query((db) =>
    db
      .select({ content: activityTable.content })
      .from(activityTable)
      .where(
        and(
          eq(activityTable.taskId, taskId),
          like(activityTable.content, pattern),
        ),
      ),
  );

  if (
    activityRefs.some((ref) => contentReferencesAsset(ref.content, assetId))
  ) {
    return true;
  }

  return false;
});

export const deleteOrphanedAssetsEffect = Effect.fn("storage.deleteOrphans")(
  function* (
    oldContent: string | null | undefined,
    newContent: string | null | undefined,
    scope: AssetCleanupScope,
  ) {
    const database = yield* Database;
    const oldIds = extractAssetIds(oldContent);
    const newIds = extractAssetIds(newContent);

    const removedIds = [...oldIds].filter((id) => !newIds.has(id));
    if (removedIds.length === 0) return;

    const assets = yield* database.query((db) =>
      db
        .select({ id: assetTable.id, objectKey: assetTable.objectKey })
        .from(assetTable)
        .where(
          and(
            inArray(assetTable.id, removedIds),
            eq(assetTable.taskId, scope.taskId),
          ),
        ),
    );

    const assetsToDelete: typeof assets = [];
    for (const asset of assets) {
      const stillReferenced = yield* isAssetReferencedElsewhereEffect(
        asset.id,
        scope.taskId,
      );
      if (!stillReferenced) {
        assetsToDelete.push(asset);
      }
    }

    if (assetsToDelete.length === 0) return;

    const deleteResults = yield* deleteS3KeysEffect(
      assetsToDelete.map((asset) => asset.objectKey),
    );

    const deletedAssetIds = assetsToDelete
      .filter(
        (_, index) =>
          deleteResults[index] !== undefined &&
          Result.isSuccess(deleteResults[index]),
      )
      .map((asset) => asset.id);

    if (deletedAssetIds.length === 0) return;

    yield* database.query((db) =>
      db.delete(assetTable).where(inArray(assetTable.id, deletedAssetIds)),
    );
  },
);

/** Promise boundary for unmigrated callers (same signature as before). */
export async function deleteOrphanedAssets(
  oldContent: string | null | undefined,
  newContent: string | null | undefined,
  scope: AssetCleanupScope,
): Promise<void> {
  await Effect.runPromise(
    deleteOrphanedAssetsEffect(oldContent, newContent, scope),
  );
}

export const getTaskAssetKeysEffect = Effect.fn("storage.taskKeys")(function* (
  taskId: string,
) {
  const database = yield* Database;
  const assets = yield* database.query((db) =>
    db
      .select({ objectKey: assetTable.objectKey })
      .from(assetTable)
      .where(eq(assetTable.taskId, taskId)),
  );

  return assets.map((a) => a.objectKey);
});

/** Promise boundary for unmigrated callers (same signature as before). */
export async function getTaskAssetKeys(taskId: string): Promise<string[]> {
  return Effect.runPromise(getTaskAssetKeysEffect(taskId));
}
