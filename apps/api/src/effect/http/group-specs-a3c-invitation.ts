import { Effect } from "effect";
import getInvitationDetailsController from "../../invitation/controllers/get-invitation-details";
import getUserPendingInvitations from "../../invitation/controllers/get-user-pending-invitations";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";

/**
 * F2-final wave A3c spec (KFL-438): invitation (2 routes). User-scoped, no
 * org middleware: /pending reads the verified user's email off the context
 * (the hono face's emailVerified gate returns an empty list); /:id is the
 * public invitation-details lookup. Both controllers are plain async -
 * wrapped in Effect.promise like the hono face's Effect.promise runRoute.
 */
export const invitationSpec: GroupSpec = {
  id: "invitation",
  prefix: "/api/invitation",
  endpoints: [
    checked<"GET", "/invitation/pending">()({
      id: "getUserPendingInvitations",
      method: "GET",
      path: "/pending",
      orgSources: [],
      orgAccess: false,
      core: ({ context }) =>
        Effect.promise(async () => {
          const user = context.get("user") as
            | { emailVerified: boolean }
            | null
            | undefined;
          if (!user?.emailVerified) {
            return [];
          }
          return getUserPendingInvitations(
            (context.get("userEmail") as string) ?? "",
          );
        }),
    }),
    {
      id: "getInvitationDetails",
      method: "GET",
      path: "/:id",
      orgSources: [],
      orgAccess: false,
      core: ({ params }) =>
        Effect.promise(() => getInvitationDetailsController(params.id ?? "")),
    },
  ],
};
