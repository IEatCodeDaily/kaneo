import { randomUUID } from "node:crypto";
import db, { schema } from "../../../apps/api/src/database";

export const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** A user with the given role inside an EXISTING organization. */
export async function addMember(organizationId: string, role: string) {
  const userId = `user-${randomUUID()}`;
  const [user] = await db
    .insert(schema.userTable)
    .values({
      id: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
      name: "Member",
    })
    .returning();
  await db.insert(schema.organizationMemberTable).values({
    organizationId,
    userId: user.id,
    role,
    joinedAt: new Date(),
  });
  return { user, organizationId };
}
