import { eq } from "drizzle-orm";
import { Effect } from "effect";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { organizationTable } from "../database/schema";
import { Database } from "../database/service";
import { ReposDisabledError, RepoValidationError } from "./errors";

/** Gates only the dedicated organization-level Repos product.
 * Board GitHub/Gitea integrations and webhook sync never pass through this middleware.
 */

/** Whether the organization-level Repos product is turned on. */
export const areReposEnabledEffect = Effect.fn("repo.areEnabled")(function* (
  organizationId: string,
) {
  if (!organizationId) return false;

  const database = yield* Database;
  const [organization] = yield* database.query((db) =>
    db
      .select({ reposEnabled: organizationTable.reposEnabled })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1),
  );

  return Boolean(organization?.reposEnabled);
});

/** Promise boundary (same signature as before the migration). */
export async function areReposEnabled(organizationId: string) {
  return Effect.runPromise(areReposEnabledEffect(organizationId));
}

export const assertReposEnabledEffect = Effect.fn("repo.assertEnabled")(
  function* (
    organizationId: string,
  ) {
    if (!organizationId) {
      return yield* new RepoValidationError({
        message: "Organization ID could not be determined",
      });
    }

    if (!(yield* areReposEnabledEffect(organizationId))) {
      return yield* new ReposDisabledError({
        message: "Repos is not enabled for this organization",
      });
    }
  },
);

/** Promise boundary (same signature as before the migration). */
export async function assertReposEnabled(organizationId: string) {
  await Effect.runPromise(assertReposEnabledEffect(organizationId));
}

/** Hono guard middleware (stays plain per the README carve-out). */
export async function requireReposEnabled(c: Context, next: Next) {
  const organizationId = c.get("organizationId");
  if (!organizationId) {
    throw new HTTPException(400, {
      message: "Organization ID could not be determined",
    });
  }

  await assertReposEnabled(organizationId);

  return next();
}
