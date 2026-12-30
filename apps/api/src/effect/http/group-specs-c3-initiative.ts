import { Effect } from "effect";
import * as v from "valibot";
import { INITIATIVE_STATUSES } from "../../database/schema";
import { refreshGitHubDelegationGrantEffect } from "../../github-delegation";
import {
  disconnectGitHubDelegationWireEffect,
  githubDelegationStatusWireEffect,
  initiateGitHubDelegationWireEffect,
} from "../../github-delegation/controllers/wire";
import { HTTPException } from "../../http-exception";
import {
  detailEffect,
  resolveSlugEffect,
} from "../../initiative/controllers/detail";
import {
  addInitiativeResourceEffect,
  addInitiativeUpdateEffect,
  createInitiativeEffect,
  deleteInitiativeResourceEffect,
  eligibleProjectsEffect,
  linkProjectEffect,
  unlinkProjectEffect,
  updateInitiativeEffect,
} from "../../initiative/controllers/mutations";
import { workDigest } from "../../initiative/digest";
import {
  initiativeSummaries,
  resourceTypes,
} from "../../initiative/projection";
import { VALID_PRIORITIES } from "../../task/validate-task-fields";
import { checked } from "./contract-guard";
import type { EndpointSpec, GroupSpec } from "./group-factory";
import {
  JSON_BODY_CONTENT_TYPE,
  validateQuery,
  wireValidationFailure,
} from "./wire";
import type { WireEndpointConfig } from "./wire-executor";

/**
 * F2-final wave C3 specs (KFL-438): initiative + github-delegation.
 * Registration order is the hono faces' order. Merged main observes 12
 * initiative routes and 4 authenticated delegation routes.
 *
 * Executor-coverage boundary (scoped OUT, reported as an executor gap):
 * GET /api/github-delegation/callback is deliberately mounted before the API
 * auth middleware and performs its own browser-session check inside the
 * redirect core. The executor always runs authenticateApiRequest first and
 * has no unauthenticated-route hook, so that surface stays Hono-only.
 *
 * Known ceiling (declared, not a parity gap): GET /api/github-delegation/
 * initiate mutates OAuth state (delete + insert). serve.ts's GET fall-through
 * re-serves the hono face after an ambiguous Effect-face failure, so a
 * post-persistence failure can re-issue the state (the authorization-code
 * exchange itself happens only in the callback, after single-use state
 * consumption). State is single-use and regenerated per attempt, so the CSRF
 * posture holds.
 *
 * Initiative's nested mutation validators (PATCH /:id, PUT projects, POST
 * updates, POST resources) sit AFTER organizationAccess + permission on the
 * hono face. The executor's bodySchema channel validates before access, so
 * those four bodies are validated in the probe position instead - the exact
 * post-permission handler-chain position.
 */

type Sources = WireEndpointConfig["orgSources"];

const fromQuery: Sources = [{ type: "query", key: "organizationId" }];
const fromBody: Sources = [{ type: "body", key: "organizationId" }];
const noOrg: Sources = [];

const read = { project: ["read"] };
const update = { project: ["update"] };
const create = { project: ["create"] };
const readAndUpdate = { project: ["read", "update"] };

const requiredText = (max: number) =>
  v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max));
const optionalText = (max: number) =>
  v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(max))));
const org = v.object({ organizationId: requiredText(128) });
const slug = v.pipe(
  v.string(),
  v.trim(),
  v.toLowerCase(),
  v.maxLength(63),
  v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
);
const fields = v.object({
  name: requiredText(255),
  objective: requiredText(12000),
  successCriteria: requiredText(12000),
  ownerId: requiredText(128),
  leadTeamId: optionalText(128),
  icon: optionalText(64),
  color: optionalText(64),
  status: v.optional(v.picklist(INITIATIVE_STATUSES)),
  priority: v.optional(v.nullable(v.picklist(VALID_PRIORITIES))),
  targetDate: v.pipe(
    v.string(),
    v.isoDate(),
    v.check((value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
      );
    }),
  ),
  slug: v.optional(slug),
});
const patchFields = v.object({
  ...v.partial(fields).entries,
  archived: v.optional(v.boolean()),
});
const createInitiativeBodySchema = v.object({
  ...fields.entries,
  ...org.entries,
});
const linkProjectBodySchema = v.object({ projectId: requiredText(128) });
const initiativeUpdateBodySchema = v.object({
  content: requiredText(20000),
  health: v.picklist(["on-track", "at-risk", "off-track"]),
});
const initiativeResourceBodySchema = v.object({
  resourceType: v.picklist(resourceTypes),
  resourceId: requiredText(128),
  relationship: v.picklist(["context", "supporting"]),
  note: optionalText(2000),
});

/**
 * hono-openapi's validator("json", ...) replay at the post-permission probe
 * position. This is the same content-type gate, malformed-json HTTPException,
 * standard-schema validation, failure response, and validated-value handoff
 * as the executor's bodySchema channel - only the chain position differs.
 */
export const lateJson = (
  schema: v.GenericSchema,
): NonNullable<EndpointSpec["probe"]> =>
  async function validateLateJson({ context }) {
    const contentType = context.req.header("content-type");
    let raw: unknown = {};
    if (contentType && JSON_BODY_CONTENT_TYPE.test(contentType)) {
      try {
        raw = await context.req.json();
      } catch {
        throw new HTTPException(400, {
          message: "Malformed JSON in request body",
        });
      }
    }
    const result = await schema["~standard"].validate(raw);
    if (result.issues) {
      throw new HTTPException(400, {
        res: wireValidationFailure(raw, [...result.issues]),
      });
    }
    return result.value;
  };

/**
 * hono-openapi's validator("query", ...) replay at the post-permission probe
 * position: the same hono query parser, standard-schema validation, failure
 * response, and validated-value handoff as the executor's querySchema
 * channel - only the chain position differs.
 */
export const lateQuery = (
  schema: v.GenericSchema,
): NonNullable<EndpointSpec["probe"]> =>
  async function validateLateQuery({ request }) {
    const result = await validateQuery(schema, request);
    if (result instanceof Response) {
      throw new HTTPException(400, { res: result });
    }
    return result;
  };

export const initiativeSpec: GroupSpec = {
  id: "initiative",
  prefix: "/api/initiative",
  endpoints: [
    checked<"GET", "/initiative">()({
      id: "listInitiatives",
      method: "GET",
      path: "/",
      querySchema: v.object({
        ...org.entries,
        includeArchived: v.optional(v.picklist(["true", "false"])),
      }),
      orgSources: fromQuery,
      permission: read,
      // The hono face awaits the raw promise in the handler body, so an
      // untagged rejection renders as on-error's JSON 500. The probe runs the
      // same plain function at the same boundary (rejections reach
      // handleAppError), never through runRoute's plain-text 500.
      probe: ({ organizationId, userId, request }) =>
        initiativeSummaries(
          organizationId,
          userId,
          new URL(request.url).searchParams.get("includeArchived") === "true",
        ),
      core: ({ probeResult }) =>
        Effect.succeed(
          probeResult as Awaited<ReturnType<typeof initiativeSummaries>>,
        ),
    }),
    checked<"GET", "/initiative/digest">()({
      id: "getInitiativeDigest",
      method: "GET",
      path: "/digest",
      querySchema: org,
      orgSources: fromQuery,
      permission: read,
      // Same raw-await boundary as the list route — see the probe note there.
      probe: ({ organizationId, userId }) => workDigest(organizationId, userId),
      core: ({ probeResult }) =>
        Effect.succeed(probeResult as Awaited<ReturnType<typeof workDigest>>),
    }),
    checked<"GET", "/initiative/resolve/:slug">()({
      id: "resolveInitiativeSlug",
      method: "GET",
      path: "/resolve/:slug",
      querySchema: org,
      orgSources: fromQuery,
      permission: read,
      core: ({ organizationId, userId, params }) =>
        resolveSlugEffect(organizationId, userId, params.slug ?? ""),
    }),
    checked<"GET", "/initiative/:id">()({
      id: "getInitiative",
      method: "GET",
      path: "/:id",
      querySchema: org,
      orgSources: fromQuery,
      permission: read,
      core: ({ organizationId, userId, params }) =>
        detailEffect(organizationId, userId, params.id ?? ""),
    }),
    checked<"POST", "/initiative">()({
      id: "createInitiative",
      method: "POST",
      path: "/",
      bodySchema: createInitiativeBodySchema,
      orgSources: fromBody,
      permission: create,
      core: ({ body, userId }) => {
        const {
          organizationId,
          slug: requested,
          ...initiativeBody
        } = body as v.InferOutput<typeof createInitiativeBodySchema>;
        return createInitiativeEffect({
          organizationId,
          userId,
          body: initiativeBody as Omit<
            Record<string, unknown>,
            "organizationId" | "slug"
          > & { ownerId: string },
          requested,
        });
      },
    }),
    checked<"PATCH", "/initiative/:id", "late-body">()({
      id: "updateInitiative",
      method: "PATCH",
      path: "/:id",
      querySchema: org,
      orgSources: fromQuery,
      permission: update,
      probe: lateJson(patchFields),
      core: ({ organizationId, userId, params, probeResult }) => {
        const { archived, ...patchBody } = probeResult as v.InferOutput<
          typeof patchFields
        >;
        return updateInitiativeEffect({
          organizationId,
          userId,
          id: params.id ?? "",
          archived,
          body: patchBody as Record<string, unknown>,
        });
      },
    }),
    checked<"GET", "/initiative/:id/eligible-projects">()({
      id: "listEligibleInitiativeProjects",
      method: "GET",
      path: "/:id/eligible-projects",
      querySchema: org,
      orgSources: fromQuery,
      permission: readAndUpdate,
      core: ({ organizationId, userId, params }) =>
        eligibleProjectsEffect(organizationId, userId, params.id ?? ""),
    }),
    checked<"PUT", "/initiative/:id/projects", "late-body">()({
      id: "linkInitiativeProject",
      method: "PUT",
      path: "/:id/projects",
      querySchema: org,
      orgSources: fromQuery,
      permission: update,
      probe: lateJson(linkProjectBodySchema),
      core: ({ organizationId, userId, params, probeResult }) =>
        linkProjectEffect({
          organizationId,
          userId,
          initiativeId: params.id ?? "",
          projectId: (
            probeResult as v.InferOutput<typeof linkProjectBodySchema>
          ).projectId,
        }),
    }),
    checked<"DELETE", "/initiative/:id/projects/:projectId">()({
      id: "unlinkInitiativeProject",
      method: "DELETE",
      path: "/:id/projects/:projectId",
      querySchema: org,
      orgSources: fromQuery,
      permission: update,
      core: ({ organizationId, userId, params }) =>
        unlinkProjectEffect({
          organizationId,
          userId,
          initiativeId: params.id ?? "",
          projectId: params.projectId ?? "",
        }),
    }),
    checked<"POST", "/initiative/:id/updates", "late-body">()({
      id: "addInitiativeUpdate",
      method: "POST",
      path: "/:id/updates",
      querySchema: org,
      orgSources: fromQuery,
      permission: update,
      probe: lateJson(initiativeUpdateBodySchema),
      core: ({ organizationId, userId, params, probeResult }) => {
        const { content, health } = probeResult as v.InferOutput<
          typeof initiativeUpdateBodySchema
        >;
        return addInitiativeUpdateEffect({
          organizationId,
          userId,
          initiativeId: params.id ?? "",
          content,
          health,
        });
      },
    }),
    checked<"POST", "/initiative/:id/resources", "late-body">()({
      id: "addInitiativeResource",
      method: "POST",
      path: "/:id/resources",
      querySchema: org,
      orgSources: fromQuery,
      permission: update,
      probe: lateJson(initiativeResourceBodySchema),
      core: ({ organizationId, userId, params, probeResult }) => {
        const { resourceType, resourceId, relationship, note } =
          probeResult as v.InferOutput<typeof initiativeResourceBodySchema>;
        return addInitiativeResourceEffect({
          organizationId,
          userId,
          initiativeId: params.id ?? "",
          resourceType,
          resourceId,
          relationship,
          note: note ?? null,
        });
      },
    }),
    {
      id: "deleteInitiativeResource",
      method: "DELETE",
      path: "/:id/resources/:linkId",
      querySchema: org,
      orgSources: fromQuery,
      permission: update,
      core: ({ organizationId, userId, params }) =>
        deleteInitiativeResourceEffect({
          organizationId,
          userId,
          initiativeId: params.id ?? "",
          linkId: params.linkId ?? "",
        }),
    },
  ],
};

export const githubDelegationSpec: GroupSpec = {
  id: "github-delegation",
  prefix: "/api/github-delegation",
  endpoints: [
    {
      id: "initiateGitHubDelegation",
      method: "GET",
      path: "/initiate",
      orgAccess: false,
      orgSources: noOrg,
      core: ({ userId, context }) => {
        const session = context.get("session") as { id?: string } | null;
        return Effect.map(
          initiateGitHubDelegationWireEffect(userId, session?.id),
          (url) =>
            new Response(null, {
              status: 302,
              headers: { Location: url },
            }),
        );
      },
    },
    {
      id: "getGitHubDelegationStatus",
      method: "GET",
      path: "/status",
      orgAccess: false,
      orgSources: noOrg,
      core: ({ userId }) => githubDelegationStatusWireEffect(userId),
    },
    {
      id: "refreshGitHubDelegation",
      method: "POST",
      path: "/refresh",
      orgAccess: false,
      orgSources: noOrg,
      emptyResponse: true,
      core: ({ userId }) => refreshGitHubDelegationGrantEffect(userId),
    },
    {
      id: "disconnectGitHubDelegation",
      method: "DELETE",
      path: "/disconnect",
      orgAccess: false,
      orgSources: noOrg,
      emptyResponse: true,
      core: ({ userId }) => disconnectGitHubDelegationWireEffect(userId),
    },
  ],
};
