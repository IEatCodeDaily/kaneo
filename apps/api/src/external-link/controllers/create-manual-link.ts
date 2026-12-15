import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { externalLinkTable } from "../../database/schema";
import { Database } from "../../database/service";

/**
 * #265: a resource is literally a link to wherever something already lives.
 *
 * Manual links are stored in the same table as integration-owned ones so the
 * Resources list has a single source: `integrationId` is null for a manual link,
 * `externalId` holds the URL (its own identifier), and `resourceType` is "link".
 *
 * Deliberately NOT built here: object storage, upload accounting, or
 * deduplication. A resource records *where* something is, not the bytes.
 */
export const MANUAL_RESOURCE_TYPE = "link";

export const createManualLinkEffect = Effect.fn("externalLink.createManual")(
  function* ({
    taskId,
    url,
    title,
  }: {
    taskId: string;
    url: string;
    title?: string | null;
  }) {
    const database = yield* Database;

    // Re-adding a URL the task already carries is a no-op rather than an
    // error: the same link can legitimately arrive from the description and
    // from a manual add, and the user asked for links, not a conflict dialog.
    const existing = yield* database.query((db) =>
      db.query.externalLinkTable.findFirst({
        where: and(
          eq(externalLinkTable.taskId, taskId),
          eq(externalLinkTable.url, url),
        ),
      }),
    );

    if (existing) {
      return {
        ...existing,
        metadata: existing.metadata ? JSON.parse(existing.metadata) : null,
      };
    }

    const trimmedTitle = title?.trim();

    const [created] = yield* database.query((db) =>
      db
        .insert(externalLinkTable)
        .values({
          taskId,
          integrationId: null,
          // The URL is the manual link's own identifier; `externalId` stays
          // NOT NULL so integration sync paths can keep treating it as a string.
          externalId: url,
          resourceType: MANUAL_RESOURCE_TYPE,
          url,
          title: trimmedTitle ? trimmedTitle : null,
        })
        .returning(),
    );

    if (!created) return undefined;

    return { ...created, metadata: null };
  },
);

/** Promise boundary (same signature as before the migration). */
const createManualLink = (input: {
  taskId: string;
  url: string;
  title?: string | null;
}) => Effect.runPromise(createManualLinkEffect(input));

export { createManualLink };
