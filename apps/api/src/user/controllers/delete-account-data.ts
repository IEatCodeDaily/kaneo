import { APIError } from "better-auth/api";
import { and, eq, inArray, or } from "drizzle-orm";
import { Cause, Effect, Exit } from "effect";
import type { DatabaseInstance } from "../../database";
import {
  organizationMemberTable,
  organizationTable,
  projectBoardTable,
  projectMilestoneTable,
  projectRepoTable,
  projectTable,
  projectTableLinkTable,
  projectTicketTable,
  projectUpdateTable,
} from "../../database/schema";
import { Database } from "../../database/service";
import {
  formatBlockedOrganizationsMessage,
  hasOwnerRole,
  type OrganizationMembershipSummary,
  planAccountDeletion,
} from "../account-deletion";
import { UserAccountDeletionConflictError } from "../errors";

type Tx = Parameters<Parameters<DatabaseInstance["transaction"]>[0]>[0];

async function collectMemberships(
  tx: Tx,
  userId: string,
): Promise<OrganizationMembershipSummary[]> {
  const own = await tx
    .select({ organizationId: organizationMemberTable.organizationId })
    .from(organizationMemberTable)
    .where(eq(organizationMemberTable.userId, userId));
  if (own.length === 0) return [];

  const members = await tx
    .select({
      organizationId: organizationMemberTable.organizationId,
      organizationName: organizationTable.name,
      userId: organizationMemberTable.userId,
      role: organizationMemberTable.role,
    })
    .from(organizationMemberTable)
    .innerJoin(
      organizationTable,
      eq(organizationMemberTable.organizationId, organizationTable.id),
    )
    .where(
      inArray(
        organizationMemberTable.organizationId,
        own.map((row) => row.organizationId),
      ),
    );

  return own.map(({ organizationId }) => {
    const inOrg = members.filter((m) => m.organizationId === organizationId);
    const self = inOrg.find((m) => m.userId === userId);
    return {
      organizationId,
      organizationName: inOrg[0]?.organizationName ?? "organization",
      isOwner: hasOwnerRole(self?.role ?? ""),
      memberCount: inOrg.length,
      ownerCount: inOrg.filter((m) => hasOwnerRole(m.role)).length,
    };
  });
}

/*
  Project records reference their lead/author with ON DELETE RESTRICT, so the
  user row cannot be removed while any remain. They are shared work, so we
  refuse instead of silently reassigning or deleting them.
*/
async function findRetainedProjectNames(tx: Tx, userId: string) {
  const refs = [
    tx
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(
        or(
          eq(projectTable.leadUserId, userId),
          eq(projectTable.createdBy, userId),
        ),
      ),
    tx
      .select({ id: projectMilestoneTable.projectId })
      .from(projectMilestoneTable)
      .where(eq(projectMilestoneTable.completedBy, userId)),
    tx
      .select({ id: projectTicketTable.projectId })
      .from(projectTicketTable)
      .where(eq(projectTicketTable.addedBy, userId)),
    tx
      .select({ id: projectBoardTable.projectId })
      .from(projectBoardTable)
      .where(eq(projectBoardTable.createdBy, userId)),
    tx
      .select({ id: projectRepoTable.projectId })
      .from(projectRepoTable)
      .where(eq(projectRepoTable.createdBy, userId)),
    tx
      .select({ id: projectTableLinkTable.projectId })
      .from(projectTableLinkTable)
      .where(eq(projectTableLinkTable.createdBy, userId)),
    tx
      .select({ id: projectUpdateTable.projectId })
      .from(projectUpdateTable)
      .where(eq(projectUpdateTable.authorId, userId)),
  ];
  const ids = new Set<string>();
  for (const query of refs) {
    for (const row of await query) ids.add(row.id);
  }
  if (ids.size === 0) return [];

  const rows = await tx
    .select({ name: projectTable.name })
    .from(projectTable)
    .where(inArray(projectTable.id, [...ids]));
  return rows.map((row) => row.name);
}

/**
 * Tx-abort marker: the pre-migration code threw inside the drizzle
 * transaction to force a ROLLBACK of the deletes already applied when the
 * deletion is refused. The marker rethrows past the query seam (mapped to
 * DatabaseError unless caught below) and keeps the typed error surface
 * outside the tx callback.
 */
class RefusedDeletion extends Error {}

export const deleteAccountDataEffect = Effect.fn("user.deleteAccountData")(
  function* (userId: string) {
    const database = yield* Database;

    // Result flags, not throws: a typed error raised inside the drizzle
    // transaction callback would resurface as a DatabaseError.
    let blockedNames: string[] = [];
    let retainedNames: string[] = [];

    const plan = yield* database.query((tx) =>
      tx
        .transaction(async (inner) => {
          const memberships = await collectMemberships(inner, userId);
          const deletionPlan = planAccountDeletion(memberships);

          if (deletionPlan.blockedOrganizationNames.length > 0) {
            blockedNames = deletionPlan.blockedOrganizationNames;
            return null;
          }

          if (deletionPlan.organizationIdsToDelete.length > 0) {
            await inner
              .delete(organizationTable)
              .where(
                inArray(
                  organizationTable.id,
                  deletionPlan.organizationIdsToDelete,
                ),
              );
          }

          if (deletionPlan.organizationIdsToLeave.length > 0) {
            await inner
              .delete(organizationMemberTable)
              .where(
                and(
                  eq(organizationMemberTable.userId, userId),
                  inArray(
                    organizationMemberTable.organizationId,
                    deletionPlan.organizationIdsToLeave,
                  ),
                ),
              );
          }

          const retained = await findRetainedProjectNames(inner, userId);
          if (retained.length > 0) {
            retainedNames = retained;
            // Aborts the transaction: the deletes above must roll back (the
            // pre-migration APIError throw did exactly that).
            throw new RefusedDeletion();
          }

          return deletionPlan;
        })
        .catch(async (error) => {
          if (error instanceof RefusedDeletion) return null;
          throw error;
        }),
    );

    if (blockedNames.length > 0) {
      return yield* new UserAccountDeletionConflictError({
        message: formatBlockedOrganizationsMessage(blockedNames),
      });
    }
    if (retainedNames.length > 0) {
      const list = retainedNames.map((name) => `"${name}"`).join(", ");
      return yield* new UserAccountDeletionConflictError({
        message: `You still lead or authored records in ${list}. Reassign the project lead or ask an admin to archive ${retainedNames.length === 1 ? "it" : "them"} before deleting your account.`,
      });
    }

    return plan;
  },
);

/**
 * Promise boundary (same signature as before the migration). Better Auth's
 * deleteUser.beforeDelete hook consumes this: the conflict failure converts
 * back to the APIError("CONFLICT") the hook contract expects; any other
 * failure keeps its raw face.
 */
export const deleteAccountData = async (userId: string) => {
  const exit = await Effect.runPromiseExit(deleteAccountDataEffect(userId));
  if (Exit.isFailure(exit)) {
    const error = Cause.squash(exit.cause);
    if (error instanceof UserAccountDeletionConflictError) {
      throw new APIError("CONFLICT", { message: error.message });
    }
    throw error;
  }
  return exit.value;
};

export default deleteAccountData;
