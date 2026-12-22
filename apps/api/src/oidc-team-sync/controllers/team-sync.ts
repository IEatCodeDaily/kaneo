import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import * as v from "valibot";
import { schema } from "../../database";
import { Database } from "../../database/service";
import { OidcTeamSyncValidationError } from "../errors";

export const oidcTeamSyncBodySchema = v.object({
  organizationId: v.pipe(v.string(), v.minLength(1)),
  claimPath: v.pipe(
    v.string(),
    v.trim(),
    v.regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/),
  ),
  roleMappings: v.array(
    v.object({
      role: v.pipe(v.string(), v.trim(), v.minLength(1)),
      teamId: v.pipe(v.string(), v.minLength(1)),
    }),
  ),
});

export const listOidcTeamSyncEffect = Effect.fn("oidcTeamSync.list")(
  function* () {
    const database = yield* Database;
    // Pre-migration this was a concurrent Promise.all (README pattern 9).
    const [configs, teams] = yield* Effect.all(
      [
        database.query((db) =>
          db.select().from(schema.oidcTeamSyncConfigTable),
        ),
        database.query((db) =>
          db
            .select({
              id: schema.teamTable.id,
              name: schema.teamTable.name,
              source: schema.teamTable.source,
              organizationId: schema.teamTable.organizationId,
              organizationName: schema.organizationTable.name,
            })
            .from(schema.teamTable)
            .innerJoin(
              schema.organizationTable,
              eq(schema.teamTable.organizationId, schema.organizationTable.id),
            ),
        ),
      ],
      { concurrency: "unbounded" },
    );
    return { configs, teams };
  },
);

export const saveOidcTeamSyncEffect = Effect.fn("oidcTeamSync.save")(
  function* (body: {
    organizationId: string;
    claimPath: string;
    roleMappings: Array<{ role: string; teamId: string }>;
  }) {
    const database = yield* Database;
    const mappedTeamIds = [
      ...new Set(body.roleMappings.map(({ teamId }) => teamId)),
    ];

    if (mappedTeamIds.length > 0) {
      const eligibleTeams = yield* database.query((db) =>
        db
          .select({ id: schema.teamTable.id })
          .from(schema.teamTable)
          .where(
            and(
              eq(schema.teamTable.organizationId, body.organizationId),
              eq(schema.teamTable.source, "oidc"),
            ),
          ),
      );
      const eligibleIds = new Set(eligibleTeams.map(({ id }) => id));
      if (mappedTeamIds.some((teamId) => !eligibleIds.has(teamId))) {
        return yield* new OidcTeamSyncValidationError({
          message:
            "Mappings may only target IdP-synced teams in this organization",
        });
      }
    }

    const [saved] = yield* database.query((db) =>
      db
        .insert(schema.oidcTeamSyncConfigTable)
        .values(body)
        .onConflictDoUpdate({
          target: schema.oidcTeamSyncConfigTable.organizationId,
          set: {
            claimPath: body.claimPath,
            roleMappings: body.roleMappings,
          },
        })
        .returning(),
    );

    return saved;
  },
);
