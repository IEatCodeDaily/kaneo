import { count, eq } from "drizzle-orm";
import db, { schema } from "../../database";
import { wireJson } from "../../effect/http/wire";

export type InstanceStatus = {
  hasUsers: boolean;
  hasAdmin: boolean;
};

async function getInstanceStatus(): Promise<InstanceStatus> {
  const [totalRow] = await db.select({ value: count() }).from(schema.userTable);
  const [adminRow] = await db
    .select({ value: count() })
    .from(schema.userTable)
    .where(eq(schema.userTable.role, "admin"));

  return {
    hasUsers: (totalRow?.value ?? 0) > 0,
    hasAdmin: (adminRow?.value ?? 0) > 0,
  };
}

export async function getInstanceStatusHandler() {
  return wireJson(await getInstanceStatus());
}

export default getInstanceStatus;
