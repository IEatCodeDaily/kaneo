import db from "../../database";
import { taskTemplateTable } from "../../database/schema";

export async function createTaskTemplate(
  organizationId: string,
  input: { name: string; data: unknown },
) {
  const [created] = await db
    .insert(taskTemplateTable)
    .values({ organizationId, ...input })
    .returning();
  return created;
}
