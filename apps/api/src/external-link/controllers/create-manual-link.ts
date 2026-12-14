import { and, eq } from "drizzle-orm";
import db from "../../database";
import { externalLinkTable } from "../../database/schema";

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

export async function createManualLink({
  taskId,
  url,
  title,
}: {
  taskId: string;
  url: string;
  title?: string | null;
}) {
  // Re-adding a URL the task already carries is a no-op rather than an
  // error: the same link can legitimately arrive from the description and
  // from a manual add, and the user asked for links, not a conflict dialog.
  const existing = await db.query.externalLinkTable.findFirst({
    where: and(eq(externalLinkTable.taskId, taskId), eq(externalLinkTable.url, url)),
  });

  if (existing) {
    return {
      ...existing,
      metadata: existing.metadata ? JSON.parse(existing.metadata) : null,
    };
  }

  const trimmedTitle = title?.trim();

  const [created] = await db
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
    .returning();

  if (!created) return undefined;

  return { ...created, metadata: null };
}
