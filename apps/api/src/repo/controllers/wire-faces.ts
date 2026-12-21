import { Effect } from "effect";
import { assetTable } from "../../database/schema";
import { Database } from "../../database/service";
import { wireJson } from "../../effect/http/wire";
import {
  assertRepoMediaKeyMatchesContext,
  isImageContentType,
  validateTaskAssetUploadInput,
} from "../../storage/s3";
import { syncRepo, syncRepoEffect } from "../services/sync-gitea-repo";

/**
 * Shared wire cores for the two repo routes whose hono handlers choose
 * the SUCCESS-CHANNEL response (status and body) inside the handler body.
 * Both faces import THESE generators, so the bytes cannot drift; the
 * Response values pass through the Effect executor verbatim (hono's
 * Context#json is mirrored by wireJson).
 */

export const finalizeRepoMediaUploadWire = (input: {
  organizationId: string;
  repoId: string;
  userId: string;
  key: string;
  filename: string;
  contentType: string;
  size: number;
  surface: "description" | "comment";
}) =>
  Effect.gen(function* () {
    validateTaskAssetUploadInput(input.contentType, input.size);
    if (
      !assertRepoMediaKeyMatchesContext(input.key.trim(), {
        organizationId: input.organizationId,
        repoId: input.repoId,
        surface: input.surface,
      })
    ) {
      return wireJson(
        { message: "Upload key does not match repo context" },
        400,
      );
    }
    const database = yield* Database;
    const [asset] = yield* database.query((db) =>
      db
        .insert(assetTable)
        .values({
          organizationId: input.organizationId,
          repoId: input.repoId,
          boardId: null,
          objectKey: input.key.trim(),
          filename: input.filename,
          mimeType: input.contentType,
          size: input.size,
          kind: isImageContentType(input.contentType) ? "image" : "attachment",
          surface: input.surface,
          createdBy: input.userId,
        })
        .returning({ id: assetTable.id }),
    );
    if (!asset) {
      return wireJson({ message: "Failed to create asset record" }, 500);
    }
    return wireJson({
      id: asset.id,
      repoId: input.repoId,
      url: `/api/asset/${asset.id}`,
    });
  });

export const syncRepoWire = (input: { repoId: string; background: boolean }) =>
  Effect.gen(function* () {
    // Connecting a repository must not hang on the first mirror. A real
    // repository's full issue+PR pagination runs well past the 60s an edge
    // proxy will hold the request open, which surfaced as a 504 on connect even
    // though the repo row had already been created. Kick the mirror off and
    // let the repo populate; failures are logged, never surfaced as a failed
    // connect for work that is still in flight.
    if (input.background) {
      void syncRepo(input.repoId).catch((error) => {
        console.error(
          `Background sync failed for repo ${input.repoId}:`,
          error,
        );
      });
      return wireJson({ started: true }, 202);
    }
    return wireJson(yield* syncRepoEffect(input.repoId));
  });
