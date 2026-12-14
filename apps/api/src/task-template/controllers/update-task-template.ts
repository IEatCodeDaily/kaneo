import { and, eq } from "drizzle-orm";
import db from "../../database";
import { taskTemplateTable } from "../../database/schema";

export async function updateTaskTemplate(
  organizationId: string,
  id: string,
  input: { name: string; data: unknown },
) {
  const [updated] = await db
    .update(taskTemplateTable)
    .set(input)
    .where(
      and(
        eq(taskTemplateTable.id, id),
        eq(taskTemplateTable.organizationId, organizationId),
      ),
    )
    .returning();
  return updated;
}
