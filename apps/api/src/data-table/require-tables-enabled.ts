import { Effect } from "effect";
import { Database } from "../database/service";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { organizationTable } from "../database/schema";

const areTablesEnabledEffect = Effect.fn("data-table.areEnabled")(function* (
  organizationId: string,
): Effect.Effect<boolean, never> {
  const database = yield* Database;
  const [organization] = yield* database.query((db) =>
    db
      .select({ tablesEnabled: organizationTable.tablesEnabled })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId))
      .limit(1),
  );

  return Boolean(organization?.tablesEnabled);
});

export const areTablesEnabledEffectExport = areTablesEnabledEffect;

/** Promise boundary (same signature as before the migration). */
export async function areTablesEnabled(organizationId: string) {
  return Effect.runPromise(areTablesEnabledEffect(organizationId));
}

export async function assertTablesEnabled(organizationId: string) {
  if (!(await areTablesEnabled(organizationId))) {
    throw new HTTPException(404, { message: "Tables feature is not enabled" });
  }
}

export async function assertDashboardsEnabled(organizationId: string) {
  const [organization] = await db
    .select({ dashboardsEnabled: organizationTable.dashboardsEnabled })
    .from(organizationTable)
    .where(eq(organizationTable.id, organizationId))
    .limit(1);

  if (!organization?.dashboardsEnabled) {
    throw new HTTPException(404, {
      message: "Dashboards feature is not enabled",
    });
  }
}
