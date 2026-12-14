import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { organizationMemberTable, teamTable } from "../database/schema";
import { Database } from "../database/service";
import { ProjectValidationError } from "./errors";

/**
 * Ordinary FKs cannot enforce "the lead is an active member of THIS
 * organization" or "the lead team belongs to THIS organization" — a FK only
 * proves the row exists somewhere. Controllers must call this before every
 * create/update that sets leadUserId/leadTeamId.
 */
export const validateProjectLeadsEffect = Effect.fn("project.validateLeads")(
  function* (input: {
    organizationId: string;
    leadUserId: string;
    leadTeamId?: string | null;
  }) {
    const database = yield* Database;
    const [membership] = yield* database.query((db) =>
      db
        .select({ id: organizationMemberTable.id })
        .from(organizationMemberTable)
        .where(
          and(
            eq(organizationMemberTable.organizationId, input.organizationId),
            eq(organizationMemberTable.userId, input.leadUserId),
          ),
        )
        .limit(1),
    );
    if (!membership) {
      return yield* new ProjectValidationError({
        message: "Project lead must be an active member of the organization",
      });
    }

    const leadTeamId = input.leadTeamId;
    if (leadTeamId) {
      const [team] = yield* database.query((db) =>
        db
          .select({ id: teamTable.id })
          .from(teamTable)
          .where(
            and(
              eq(teamTable.id, leadTeamId),
              eq(teamTable.organizationId, input.organizationId),
            ),
          )
          .limit(1),
      );
      if (!team) {
        return yield* new ProjectValidationError({
          message: "Project lead team must belong to the organization",
        });
      }
    }
  },
);

/** Promise boundary (same signature as before the migration). */
export const validateProjectLeads = (input: {
  organizationId: string;
  leadUserId: string;
  leadTeamId?: string | null;
}) => Effect.runPromise(validateProjectLeadsEffect(input));
