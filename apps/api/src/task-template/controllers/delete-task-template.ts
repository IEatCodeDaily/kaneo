import { and, eq } from "drizzle-orm";
import db from "../../database";
import { taskTemplateTable } from "../../database/schema";

export async function deleteTaskTemplate(organizationId: string, id: string) {
  const [deleted] = await db
    .delete(taskTemplateTable)
    .where(
      and(
        eq(taskTemplateTable.id, id),
        eq(taskTemplateTable.organizationId, organizationId),
      ),
    )
    .returning();
  return deleted;
}
