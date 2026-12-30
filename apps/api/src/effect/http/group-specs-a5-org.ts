import { Effect } from "effect";
import * as v from "valibot";
import { publishEvent } from "../../events";
import { HTTPException } from "../../http-exception";
import { listIdentityAliasesEffect } from "../../identity/list-identity-aliases";
import { renameOrganizationSlugEffect } from "../../identity/rename-identity";
import {
  deleteOrganizationAvatarEffect,
  saveOrganizationAvatarEffect,
} from "../../organization/avatar";
import { getOrganizationMembersEffect } from "../../organization/controllers/get-organization-members";
import { getOrganizationPrincipalsEffect } from "../../organization/controllers/get-organization-principals";
import { listOrganizationsEffect } from "../../organization/controllers/list-organizations";
import { resolveAccessibleTicketIdentityEffect } from "../../organization/controllers/resolve-accessible-ticket-identity";
import {
  getVisibilityDefaultsEffect,
  updateVisibilityDefaultsEffect,
  visibilityDefaultsBodySchema,
} from "../../organization/controllers/visibility-defaults";
import { OrganizationNotFoundError } from "../../organization/errors";
import { isInstanceAdmin } from "../../utils/is-instance-admin";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave A5 spec (KFL-438): organization (10 routes). fromParam
 * sources replay the organizationId param middleware; the ticket-identity
 * resolver is the PROMOTED core (formerly inline in the hono face) and
 * does its own access checks - no org middleware. listOrganizations reads
 * the API-key metadata off the context.
 */

type Sources = WireEndpointConfig["orgSources"];

const fromParamOrg: Sources = [{ type: "param", key: "organizationId" }];

export const organizationSpec: GroupSpec = {
  id: "organization",
  prefix: "/api/organization",
  endpoints: [
    {
      id: "resolveTicketIdentity",
      method: "GET",
      path: "/:organizationSlug/ticket/:ticketKey",
      orgSources: [],
      orgAccess: false,
      core: ({ params, userId, context }) =>
        resolveAccessibleTicketIdentityEffect(
          params.organizationSlug ?? "",
          params.ticketKey ?? "",
          userId,
          (context.get("apiKey") as { id: string } | null | undefined)?.id,
        ) as unknown as Effect.Effect<unknown, unknown, never>,
    },
    {
      id: "listIdentityAliases",
      method: "GET",
      path: "/:organizationId/identity-aliases",
      orgSources: fromParamOrg,
      core: ({ organizationId }) =>
        Effect.mapError(
          listIdentityAliasesEffect(organizationId),
          () =>
            new OrganizationNotFoundError({
              message: "Organization not found",
            }),
        ),
    },
    {
      id: "renameOrganizationSlug",
      method: "PUT",
      path: "/:organizationId/slug",
      bodySchema: v.object({ slug: v.string() }),
      orgSources: fromParamOrg,
      core: ({ organizationId, body, context }) =>
        Effect.gen(function* () {
          // The hono face's inline instance-admin gate (403 "Instance
          // administrator required") precedes the rename.
          const admin = yield* Effect.promise(() => isInstanceAdmin(context));
          if (!admin) {
            throw new HTTPException(403, {
              message: "Instance administrator required",
            });
          }
          return yield* renameOrganizationSlugEffect(
            organizationId,
            body.slug as string,
          );
        }),
    },
    {
      id: "listOrganizations",
      method: "GET",
      path: "/",
      orgSources: [],
      orgAccess: false,
      core: ({ userId, context }) =>
        listOrganizationsEffect(
          userId,
          (
            context.get("apiKey") as
              | { metadata?: Record<string, string> }
              | null
              | undefined
          )?.metadata,
        ),
    },
    {
      id: "getOrganizationMembers",
      method: "GET",
      path: "/:organizationId/members",
      orgSources: fromParamOrg,
      core: ({ organizationId }) =>
        getOrganizationMembersEffect(organizationId),
    },
    {
      id: "getOrganizationPrincipals",
      method: "GET",
      path: "/:organizationId/principals",
      orgSources: fromParamOrg,
      core: ({ organizationId }) =>
        getOrganizationPrincipalsEffect(organizationId),
    },
    {
      id: "getVisibilityDefaults",
      method: "GET",
      path: "/:organizationId/visibility-defaults",
      orgSources: fromParamOrg,
      permission: { organization: ["manage_settings"] },
      core: ({ organizationId }) => getVisibilityDefaultsEffect(organizationId),
    },
    {
      id: "updateVisibilityDefaults",
      method: "PUT",
      path: "/:organizationId/visibility-defaults",
      bodySchema: visibilityDefaultsBodySchema,
      orgSources: fromParamOrg,
      permission: { organization: ["manage_settings"] },
      core: ({ organizationId, body }) =>
        Effect.gen(function* () {
          const updated = yield* updateVisibilityDefaultsEffect(
            organizationId,
            body as unknown as Parameters<
              typeof updateVisibilityDefaultsEffect
            >[1],
          );
          yield* Effect.promise(() =>
            Promise.resolve(
              publishEvent("resource-access.changed", { organizationId }),
            ),
          );
          return updated;
        }),
    },
    checked<"PUT", "/organization/:organizationId/avatar">()({
      id: "saveOrganizationAvatar",
      method: "PUT",
      path: "/:organizationId/avatar",
      bodySchema: v.object({
        contentType: v.string(),
        data: v.string(),
      }),
      orgSources: fromParamOrg,
      permission: { organization: ["manage_settings"] },
      core: ({ organizationId, body }) =>
        Effect.gen(function* () {
          const saved = yield* saveOrganizationAvatarEffect({
            organizationId,
            contentType: body.contentType as string,
            data: body.data as string,
          });
          if (!saved) {
            throw new HTTPException(404, {
              message: "Organization not found",
            });
          }
          return saved;
        }),
    }),
    checked<"DELETE", "/organization/:organizationId/avatar">()({
      id: "deleteOrganizationAvatar",
      method: "DELETE",
      path: "/:organizationId/avatar",
      orgSources: fromParamOrg,
      permission: { organization: ["manage_settings"] },
      core: ({ organizationId }) =>
        deleteOrganizationAvatarEffect(organizationId),
    }),
  ],
};
