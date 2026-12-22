import { and, eq } from "drizzle-orm";
import { Data, Effect } from "effect";
import * as v from "valibot";
import { schema } from "../../database";
import { Database } from "../../database/service";
import { publishEvent } from "../../events";

export const resourceTypeSchema = v.picklist([
  "board",
  "repo",
  "table",
  "project",
  "initiative",
] as const);
export const privilegeSchema = v.picklist(["view", "edit", "manage"] as const);
/**
 * Per-resource organization baseline: what ordinary members get with no
 * explicit grant. "none" hides the resource; null = follow the org default.
 */
export const orgPrivilegeSchema = v.nullable(
  v.picklist(["none", "view", "edit", "manage"] as const),
);
export const resourceParamsSchema = v.object({
  organizationId: v.string(),
  resourceType: resourceTypeSchema,
  resourceId: v.string(),
});
export const grantBodySchema = v.object({
  principalType: v.picklist(["user", "team"] as const),
  principalId: v.string(),
  privilege: privilegeSchema,
});
export const grantParamsSchema = v.object({
  ...resourceParamsSchema.entries,
  grantId: v.string(),
});

export type ResourceParams = v.InferOutput<typeof resourceParamsSchema>;
export type GrantBody = v.InferOutput<typeof grantBodySchema>;

export function resourceTable(resourceType: ResourceParams["resourceType"]) {
  switch (resourceType) {
    case "board":
      return schema.boardTable;
    case "repo":
      return schema.repoTable;
    case "table":
      return schema.dataTableTable;
    case "project":
      return schema.projectTable;
    case "initiative":
      return schema.initiativeTable;
  }
}

/* Typed cores for the grant flows. The HTTPException-based validation errors
   below are the ONE sanctioned sync-throw family (see effect/README.md
   pattern 4): they pass through the bridge byte-identically. */

class ResourceNotFoundError extends Data.TaggedError("ResourceNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

class PrincipalNotMemberError extends Data.TaggedError(
  "PrincipalNotMemberError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

class PrincipalTeamMismatchError extends Data.TaggedError(
  "PrincipalTeamMismatchError",
)<{
  readonly message: string;
}> {
  static status = 400;
}

class GrantNotFoundError extends Data.TaggedError("GrantNotFoundError")<{
  readonly message: string;
}> {
  static status = 404;
}

export const validateResourceEffect = Effect.fn("resourceGrant.validateResource")(
  function* (params: ResourceParams) {
    const table = resourceTable(params.resourceType);
    const database = yield* Database;
    const [resource] = yield* database.query((db) =>
      db
        .select({ id: table.id })
        .from(table)
        .where(
          and(
            eq(table.id, params.resourceId),
            eq(table.organizationId, params.organizationId),
          ),
        )
        .limit(1),
    );
    if (!resource) {
      return yield* new ResourceNotFoundError({
        message: "Resource not found",
      });
    }
  },
);

export const validatePrincipalEffect = Effect.fn("resourceGrant.validatePrincipal")(
  function* (organizationId: string, body: GrantBody) {
    const database = yield* Database;
    if (body.principalType === "user") {
      const [member] = yield* database.query((db) =>
        db
          .select({ id: schema.organizationMemberTable.id })
          .from(schema.organizationMemberTable)
          .where(
            and(
              eq(schema.organizationMemberTable.organizationId, organizationId),
              eq(schema.organizationMemberTable.userId, body.principalId),
            ),
          )
          .limit(1),
      );
      if (!member) {
        return yield* new PrincipalNotMemberError({
          message: "User is not an organization member",
        });
      }
      return;
    }
    const [team] = yield* database.query((db) =>
      db
        .select({ id: schema.teamTable.id })
        .from(schema.teamTable)
        .where(
          and(
            eq(schema.teamTable.organizationId, organizationId),
            eq(schema.teamTable.id, body.principalId),
          ),
        )
        .limit(1),
    );
    if (!team) {
      return yield* new PrincipalTeamMismatchError({
        message: "Team does not belong to the organization",
      });
    }
  },
);

export const listGrantsEffect = Effect.fn("resourceGrant.list")(function* (
  params: ResourceParams,
) {
  const database = yield* Database;
  return yield* database.query((db) =>
    db
      .select()
      .from(schema.resourceGrantTable)
      .where(
        and(
          eq(schema.resourceGrantTable.organizationId, params.organizationId),
          eq(schema.resourceGrantTable.resourceType, params.resourceType),
          eq(schema.resourceGrantTable.resourceId, params.resourceId),
        ),
      ),
  );
});

export const getOrgPrivilegeEffect = Effect.fn("resourceGrant.getOrgPrivilege")(
  function* (params: ResourceParams) {
    const table = resourceTable(params.resourceType);
    const database = yield* Database;
    const [resource] = yield* database.query((db) =>
      db
        .select({ orgPrivilege: table.orgPrivilege })
        .from(table)
        .where(
          and(
            eq(table.id, params.resourceId),
            eq(table.organizationId, params.organizationId),
          ),
        )
        .limit(1),
    );
    if (!resource) {
      return yield* new ResourceNotFoundError({
        message: "Resource not found",
      });
    }
    return { orgPrivilege: resource.orgPrivilege ?? null };
  },
);

export const setOrgPrivilegeEffect = Effect.fn("resourceGrant.setOrgPrivilege")(
  function* (
    params: ResourceParams,
    orgPrivilege: v.InferOutput<typeof orgPrivilegeSchema>,
  ) {
    const table = resourceTable(params.resourceType);
    const database = yield* Database;
    const [updated] = yield* database.query((db) =>
      db
        .update(table)
        .set({ orgPrivilege })
        .where(
          and(
            eq(table.id, params.resourceId),
            eq(table.organizationId, params.organizationId),
          ),
        )
        .returning({ orgPrivilege: table.orgPrivilege }),
    );
    if (!updated) {
      return yield* new ResourceNotFoundError({
        message: "Resource not found",
      });
    }
    yield* Effect.promise(() =>
      Promise.resolve(
        publishEvent("resource-access.changed", {
          organizationId: params.organizationId,
        }),
      ),
    );
    return { orgPrivilege: updated.orgPrivilege ?? null };
  },
);

export const putGrantEffect = Effect.fn("resourceGrant.putGrant")(function* (
  params: ResourceParams,
  body: GrantBody,
) {
  // Pre-migration this was a concurrent Promise.all (README pattern 9).
  yield* Effect.all(
    [
      validateResourceEffect(params),
      validatePrincipalEffect(params.organizationId, body),
    ],
    { concurrency: "unbounded" },
  );
  const database = yield* Database;
  const principalCondition =
    body.principalType === "user"
      ? eq(schema.resourceGrantTable.userId, body.principalId)
      : eq(schema.resourceGrantTable.teamId, body.principalId);
  const where = and(
    eq(schema.resourceGrantTable.organizationId, params.organizationId),
    eq(schema.resourceGrantTable.resourceType, params.resourceType),
    eq(schema.resourceGrantTable.resourceId, params.resourceId),
    principalCondition,
  );
  const [existing] = yield* database.query((db) =>
    db
      .select({ id: schema.resourceGrantTable.id })
      .from(schema.resourceGrantTable)
      .where(where)
      .limit(1),
  );
  const [grant] = existing
    ? yield* database.query((db) =>
        db
          .update(schema.resourceGrantTable)
          .set({ privilege: body.privilege })
          .where(eq(schema.resourceGrantTable.id, existing.id))
          .returning(),
      )
    : yield* database.query((db) =>
        db
          .insert(schema.resourceGrantTable)
          .values({
            organizationId: params.organizationId,
            resourceType: params.resourceType,
            resourceId: params.resourceId,
            userId: body.principalType === "user" ? body.principalId : null,
            teamId: body.principalType === "team" ? body.principalId : null,
            privilege: body.privilege,
          })
          .returning(),
      );
  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("resource-access.changed", {
        organizationId: params.organizationId,
      }),
    ),
  );
  return grant;
});

export const deleteGrantEffect = Effect.fn("resourceGrant.deleteGrant")(function* (
  params: v.InferOutput<typeof grantParamsSchema>,
) {
  yield* validateResourceEffect(params);
  const database = yield* Database;
  const [deleted] = yield* database.query((db) =>
    db
      .delete(schema.resourceGrantTable)
      .where(
        and(
          eq(schema.resourceGrantTable.id, params.grantId),
          eq(schema.resourceGrantTable.organizationId, params.organizationId),
          eq(schema.resourceGrantTable.resourceType, params.resourceType),
          eq(schema.resourceGrantTable.resourceId, params.resourceId),
        ),
      )
      .returning({ id: schema.resourceGrantTable.id }),
  );
  if (!deleted) {
    return yield* new GrantNotFoundError({ message: "Grant not found" });
  }
  yield* Effect.promise(() =>
    Promise.resolve(
      publishEvent("resource-access.changed", {
        organizationId: params.organizationId,
      }),
    ),
  );
  return deleted;
});

export const orgPrivilegeBodySchema = v.object({
  orgPrivilege: orgPrivilegeSchema,
});
