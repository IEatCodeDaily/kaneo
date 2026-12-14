import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { externalLinkTable } from "../../database/schema";
import { MANUAL_RESOURCE_TYPE } from "./create-manual-link";

export async function deleteManualLink({ id, taskId }: { id: string; taskId: string }) {
  const link = await db.query.externalLinkTable.findFirst({
    where: eq(externalLinkTable.id, id),
  });

  if (!link || link.taskId !== taskId) {
    throw new HTTPException(404, { message: "Resource link not found" });
  }

  // Integration-owned rows are maintained by the sync, not by hand:
  // deleting one here would silently desync the task from its upstream
  // issue and the row would simply reappear on the next webhook.
  if (link.resourceType !== MANUAL_RESOURCE_TYPE) {
    throw new HTTPException(400, {
      message: "Only manually added resource links can be removed",
    });
  }

  await db
    .delete(externalLinkTable)
    .where(
      and(
        eq(externalLinkTable.id, id),
        eq(externalLinkTable.resourceType, MANUAL_RESOURCE_TYPE),
      ),
    );

  return { success: true };
}
