import { eq } from "drizzle-orm";
import { Effect } from "effect";
import * as v from "valibot";
import { organizationTable } from "../../database/schema";
import { Database } from "../../database/service";
import {
  RESOURCE_PRIVILEGES,
  RESOURCE_TYPES,
  type ResourcePrivilege,
} from "../../resource-access";
import { OrganizationNotFoundError } from "../errors";

const privilegeSchema = v.picklist(RESOURCE_PRIVILEGES);

/**
 * The organization endpoint carries ONLY the org-wide default. Per-resource
 * baselines live on each resource (board/repo/data_table `org_privilege`,
 * NULL = follow org) and are managed through the resource-grant routes, next
 * to the explicit user/team grants they interact with.
 */
export const visibilityDefaultsBodySchema = v.object({
  defaultResourcePrivilege: privilegeSchema,
});

export type VisibilityDefaultsBody = v.InferOutput<
  typeof visibilityDefaultsBodySchema
>;

export const getVisibilityDefaultsEffect = Effect.fn(
  "organization.getVisibilityDefaults",
)(function* (organizationId: string) {
  const database = yield* Database;
  const [organization] = yield* database.query((db) =>
    db
      .select({
        defaultResourcePrivilege: organizationTable.defaultResourcePrivilege,
      })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1),
  );
  if (!organization) {
    return yield* new OrganizationNotFoundError({
      message: "Organization not found",
    });
  }
  return {
    defaultResourcePrivilege:
      organization.defaultResourcePrivilege as ResourcePrivilege,
    resourceTypes: RESOURCE_TYPES,
  };
});

/** Promise boundary (same signature as before the migration). */
export const getVisibilityDefaults = (organizationId: string) =>
  Effect.runPromise(getVisibilityDefaultsEffect(organizationId));

export const updateVisibilityDefaultsEffect = Effect.fn(
  "organization.updateVisibilityDefaults",
)(function* (organizationId: string, body: VisibilityDefaultsBody) {
  const database = yield* Database;
  const [updated] = yield* database.query((db) =>
    db
      .update(organizationTable)
      .set({ defaultResourcePrivilege: body.defaultResourcePrivilege })
      .where(eq(organizationTable.id, organizationId))
      .returning({ id: organizationTable.id }),
  );
  if (!updated) {
    return yield* new OrganizationNotFoundError({
      message: "Organization not found",
    });
  }
  return yield* getVisibilityDefaultsEffect(organizationId);
});

/** Promise boundary (same signature as before the migration). */
export const updateVisibilityDefaults = (
  organizationId: string,
  body: VisibilityDefaultsBody,
) => Effect.runPromise(updateVisibilityDefaultsEffect(organizationId, body));
