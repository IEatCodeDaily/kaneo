import { Effect } from "effect";
import { IdentityNotFoundError } from "../../identity/errors";
import { resolveTicketIdentityEffect } from "../../identity/resolve-ticket-identity";
import { getResourcePrivilege, privilegeAllows } from "../../resource-access";
import { validateOrganizationAccess } from "../../utils/validate-organization-access";

/**
 * The ticket-identity resolver (KFL-438 wave A5 promotion): formerly inline
 * in organization/index.ts - both faces replay this exact core.
 */
export const resolveAccessibleTicketIdentityEffect = Effect.fn(
  "organization.resolveAccessibleTicketIdentity",
)(function* (
  organizationSlug: string,
  ticketKey: string,
  userId: string,
  apiKeyId: string | undefined,
) {
  // The pre-migration resolve ran OUTSIDE the handler's try/catch: a db
  // failure surfaces raw (500), only access-check failures collapse to 404.
  const identity = yield* resolveTicketIdentityEffect(
    organizationSlug,
    ticketKey,
  );
  if (!identity) {
    return yield* new IdentityNotFoundError({ message: "Ticket not found" });
  }
  yield* Effect.tryPromise({
    try: async () => {
      await validateOrganizationAccess(
        userId,
        identity.organization.id,
        apiKeyId,
      );
      const privilege = await getResourcePrivilege({
        organizationId: identity.organization.id,
        resourceType: "board",
        resourceId: identity.board.id,
        userId,
      });
      if (!privilegeAllows(privilege, "view")) throw new Error("denied");
      return true;
    },
    catch: () => new IdentityNotFoundError({ message: "Ticket not found" }),
  });
  return identity;
});
