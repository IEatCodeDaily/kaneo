import { eq } from "drizzle-orm";
import { Effect } from "effect";
import {
  organizationMemberTable,
  userTable,
} from "../../database/schema";
import { Database } from "../../database/service";

export const getOrganizationMembersEffect = Effect.fn(
  "organization.getMembers",
)(function* (organizationId: string) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db
      .select({
        id: userTable.id,
        name: userTable.name,
        email: userTable.email,
        image: userTable.image,
        role: organizationMemberTable.role,
      })
      .from(organizationMemberTable)
      .innerJoin(userTable, eq(organizationMemberTable.userId, userTable.id))
      .where(eq(organizationMemberTable.organizationId, organizationId)),
  );
});

/** Promise boundary (same signature as before the migration). */
const getOrganizationMembers = (organizationId: string) =>
  Effect.runPromise(getOrganizationMembersEffect(organizationId));

export default getOrganizationMembers;
