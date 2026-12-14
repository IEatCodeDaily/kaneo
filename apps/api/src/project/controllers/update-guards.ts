import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { Database } from "../../database/service";
import {
  organizationMemberTable,
  projectTable,
} from "../../database/schema";
import { getResourcePrivilege, privilegeAllows } from "../../resource-access";
import { ProjectNotFoundError } from "../errors";

/**
 * Load the access-checked parent Project for an updates route.
 *
 * No-leak invariant: missing / cross-org / view-denied all return the
 * IDENTICAL 404 "Project not found" (mirrors resolve-project.ts).
 * `edit: true` additionally requires the edit privilege (post/edit/delete
 * update); `edit: false` only requires view.
 */
export const requireAccessibleProjectEffect = Effect.fn(
  "project.requireAccessibleProject",
)(function* (options: {
  organizationId: string;
  projectId: string;
  userId: string;
  edit?: boolean;
}) {
  const database = yield* Database;
  const [project] = yield* database.query((db) =>
    db
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, options.projectId),
          eq(projectTable.organizationId, options.organizationId),
        ),
      )
      .limit(1),
  );
  if (!project) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }

  const privilege = yield* Effect.promise(() =>
    getResourcePrivilege({
      organizationId: options.organizationId,
      resourceType: "project",
      resourceId: options.projectId,
      userId: options.userId,
    }),
  );
  if (!privilegeAllows(privilege, options.edit ? "edit" : "view")) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }
});

/**
 * Author membership check: the author must STILL be a current member of the
 * organization — an author FK alone proves nothing about present membership
 * (a departed user's account still resolves). Same 404 as the project guard.
 */
export const requireCurrentOrganizationMemberEffect = Effect.fn(
  "project.requireCurrentOrganizationMember",
)(function* (options: { organizationId: string; userId: string }) {
  const database = yield* Database;
  const [membership] = yield* database.query((db) =>
    db
      .select({ id: organizationMemberTable.id })
      .from(organizationMemberTable)
      .where(
        and(
          eq(
            organizationMemberTable.organizationId,
            options.organizationId,
          ),
          eq(organizationMemberTable.userId, options.userId),
        ),
      )
      .limit(1),
  );
  if (!membership) {
    return yield* new ProjectNotFoundError({ message: "Project not found" });
  }
});

/** Promise boundaries (same signatures as before the migration). */
export const requireAccessibleProject = (options: {
  organizationId: string;
  projectId: string;
  userId: string;
  edit?: boolean;
}) => Effect.runPromise(requireAccessibleProjectEffect(options));

export const requireCurrentOrganizationMember = (options: {
  organizationId: string;
  userId: string;
}) => Effect.runPromise(requireCurrentOrganizationMemberEffect(options));
