import { Effect } from "effect";
import { Database } from "../../../database/service";
import { publishEvent } from "../../../events";
import { requireResourcePrivilege } from "../../../resource-access";
import {
  ProjectConflictError,
  ProjectOperationError,
  ProjectResourceNotFoundError,
} from "../../errors";
import {
  type ProjectResourceRelationship,
  type ProjectResourceType,
  safeSummaryFor,
} from "../../project-resource-projection";
import {
  assertProjectPrivilegeEffect,
  findResourceByTypeEffect,
  isUniqueViolation,
  LINK_TABLE,
  normalizeNullable,
  RESOURCE_ID_COLUMN,
} from "./shared";

export type CreateProjectResourceLinkInput = {
  organizationId: string;
  projectId: string;
  userId: string;
  resourceType: ProjectResourceType;
  resourceId: string;
  relationship: ProjectResourceRelationship;
  label?: string | null;
  note?: string | null;
  rank?: number;
};

/**
 * KFL-368: create a context-only Project↔Resource link. Same-organization
 * existence and target discoverability are checked at controller level for a
 * uniform no-leak 404; the composite FK re-enforces identity for race safety.
 * A unique-violation rides out of the insert as a typed 409 via
 * `Effect.catch` (the tx-free equivalent of the old try/catch).
 */
export const createProjectResourceLinkEffect = Effect.fn(
  "project.createResourceLink",
)(function* (input: CreateProjectResourceLinkInput) {
  yield* assertProjectPrivilegeEffect(
    input.organizationId,
    input.projectId,
    input.userId,
    "edit",
  );

  const resource = yield* findResourceByTypeEffect(
    input.organizationId,
    input.resourceType,
    input.resourceId,
  );
  if (!resource) {
    return yield* new ProjectResourceNotFoundError({
      message: "Resource not found",
    });
  }

  const canView = yield* Effect.promise(() =>
    requireResourcePrivilege({
      organizationId: input.organizationId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      userId: input.userId,
      required: "view",
    }),
  );
  if (!canView) {
    return yield* new ProjectResourceNotFoundError({
      message: "Resource not found",
    });
  }

  const table = LINK_TABLE[input.resourceType];
  const idColumn = RESOURCE_ID_COLUMN[input.resourceType];

  const database = yield* Database;
  const outcome = yield* database.query(async (db) => {
    try {
      const [row] = await db
        .insert(table)
        .values({
          organizationId: input.organizationId,
          projectId: input.projectId,
          [idColumn]: input.resourceId,
          relationship: input.relationship,
          label: normalizeNullable(input.label),
          note: normalizeNullable(input.note),
          rank: input.rank ?? 0,
          createdBy: input.userId,
        })
        .returning();
      return { conflict: false as const, row };
    } catch (error) {
      // The composite FK re-enforces identity for races; a unique-violation
      // maps to the typed 409, everything else rides out as a DatabaseError.
      if (isUniqueViolation(error))
        return { conflict: true as const, row: null };
      throw error;
    }
  });

  if (outcome.conflict) {
    return yield* new ProjectConflictError({
      message: "Resource already linked",
    });
  }
  const link = outcome.row;

  if (!link) {
    return yield* new ProjectOperationError({
      message: "Failed to create link",
    });
  }

  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("project.updated", {
        organizationId: input.organizationId,
        projectId: input.projectId,
      }),
    ),
  );

  return {
    id: link.id,
    projectId: link.projectId,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    relationship: link.relationship as ProjectResourceRelationship,
    label: link.label,
    note: link.note,
    rank: link.rank,
    createdBy: link.createdBy,
    createdAt: link.createdAt,
    resource: safeSummaryFor(input.resourceType, resource),
  };
});

/** Promise boundary (same signature as before the migration). */
const createProjectResourceLink = (input: CreateProjectResourceLinkInput) =>
  Effect.runPromise(createProjectResourceLinkEffect(input));

export default createProjectResourceLink;
