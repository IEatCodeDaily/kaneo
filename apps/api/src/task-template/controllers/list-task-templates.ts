import { asc, eq } from "drizzle-orm";
import db from "../../database";
import { taskTemplateTable } from "../../database/schema";

export async function listTaskTemplates(organizationId: string) {
  return db
    .select()
    .from(taskTemplateTable)
    .where(eq(taskTemplateTable.organizationId, organizationId))
    .orderBy(asc(taskTemplateTable.name));
}
