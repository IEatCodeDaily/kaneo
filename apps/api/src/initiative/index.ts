import { Hono } from "hono";
import { validator } from "hono-openapi";
import * as v from "valibot";
import { runRoute } from "../effect/route";
import { INITIATIVE_STATUSES } from "../database/schema";
import {
  addInitiativeUpdateEffect,
  addInitiativeResourceEffect,
  createInitiativeEffect,
  deleteInitiativeResourceEffect,
  eligibleProjectsEffect,
  linkProjectEffect,
  updateInitiativeEffect,
  unlinkProjectEffect,
} from "./controllers/mutations";
import {
  detail,
  detailEffect,
  projectForLinkEffect,
  resolveSlugEffect,
} from "./controllers/detail";
import { initiativeSummaries, resourceTypes } from "./projection";
import { workDigest } from "./digest";
import { VALID_PRIORITIES } from "../task/validate-task-fields";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";

const requiredText = (max: number) =>
  v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max));
const optionalText = (max: number) =>
  v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(max))));
const org = v.object({ organizationId: requiredText(128) });
const scope = validator("query", org);
const member = organizationAccess.fromQuery();
// Both Work domains use the existing planning permissions, including existing custom roles.
const read = requireOrganizationPermission({ project: ["read"] });
const update = requireOrganizationPermission({ project: ["update"] });
const readAndUpdate = requireOrganizationPermission({
  project: ["read", "update"],
});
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
const initiative = new Hono<{
  Variables: { userId: string; organizationId: string };
}>()
  .get(
    "/",
    validator(
      "query",
      v.object({
        ...org.entries,
        includeArchived: v.optional(v.picklist(["true", "false"])),
      }),
    ),
    member,
    read,
    async (c) =>
      c.json(
        await initiativeSummaries(
          c.get("organizationId"),
          c.get("userId"),
          c.req.valid("query").includeArchived === "true",
        ),
      ),
  )
  .get("/digest", scope, member, read, async (c) =>
    c.json(await workDigest(c.get("organizationId"), c.get("userId"))),
  )
  .get("/resolve/:slug", scope, member, read, async (c) =>
    c.json(
      await runRoute(
        resolveSlugEffect(
          c.get("organizationId"),
          c.get("userId"),
          c.req.param("slug"),
        ),
      ),
    ),
  )
  .get("/:id", scope, member, read, async (c) =>
    c.json(
      await detail(c.get("organizationId"), c.get("userId"), c.req.param("id")),
    ),
  )
  .post(
    "/",
    validator("json", v.object({ ...fields.entries, ...org.entries })),
    organizationAccess.fromBody(),
    requireOrganizationPermission({ project: ["create"] }),
    async (c) => {
      const { organizationId, slug: requested, ...body } = c.req.valid("json");
      return c.json(
        await runRoute(
          createInitiativeEffect({
            organizationId,
            userId: c.get("userId"),
            body,
            requested,
          }),
        ),
      );
    },
  )
  .patch(
    "/:id",
    scope,
    member,
    update,
    validator("json", patchFields),
    async (c) => {
      const { archived, ...body } = c.req.valid("json");
      return c.json(
        await runRoute(
          updateInitiativeEffect({
            organizationId: c.get("organizationId"),
            userId: c.get("userId"),
            id: c.req.param("id"),
            archived,
            body,
          }),
        ),
      );
    },
  )
  .get("/:id/eligible-projects", scope, member, readAndUpdate, async (c) =>
    c.json(
      await runRoute(
        eligibleProjectsEffect(
          c.get("organizationId"),
          c.get("userId"),
          c.req.param("id"),
        ),
      ),
    ),
  )
  .put(
    "/:id/projects",
    scope,
    member,
    update,
    validator("json", v.object({ projectId: requiredText(128) })),
    async (c) => {
      const { projectId } = c.req.valid("json");
      return c.json(
        await runRoute(
          linkProjectEffect({
            organizationId: c.get("organizationId"),
            userId: c.get("userId"),
            initiativeId: c.req.param("id"),
            projectId,
          }),
        ),
      );
    },
  )
  .delete(
    "/:id/projects/:projectId",
    scope,
    member,
    update,
    async (c) => {
      const { id, projectId } = c.req.param();
      return c.json(
        await runRoute(
          unlinkProjectEffect({
            organizationId: c.get("organizationId"),
            userId: c.get("userId"),
            initiativeId: id,
            projectId,
          }),
        ),
      );
    },
  )
  .post(
    "/:id/updates",
    scope,
    member,
    update,
    validator(
      "json",
      v.object({
        content: requiredText(20000),
        health: v.picklist(["on-track", "at-risk", "off-track"]),
      }),
    ),
    async (c) => {
      const { content, health } = c.req.valid("json");
      return c.json(
        await runRoute(
          addInitiativeUpdateEffect({
            organizationId: c.get("organizationId"),
            userId: c.get("userId"),
            initiativeId: c.req.param("id"),
            content,
            health,
          }),
        ),
      );
    },
  )
  .post(
    "/:id/resources",
    scope,
    member,
    update,
    validator(
      "json",
      v.object({
        resourceType: v.picklist(resourceTypes),
        resourceId: requiredText(128),
        relationship: v.picklist(["context", "supporting"]),
        note: optionalText(2000),
      }),
    ),
    async (c) => {
      const { resourceType, resourceId, relationship, note } =
        c.req.valid("json");
      return c.json(
        await runRoute(
          addInitiativeResourceEffect({
            organizationId: c.get("organizationId"),
            userId: c.get("userId"),
            initiativeId: c.req.param("id"),
            resourceType,
            resourceId,
            relationship,
            note: note ?? null,
          }),
        ),
      );
    },
  )
  .delete(
    "/:id/resources/:linkId",
    scope,
    member,
    update,
    async (c) => {
      const { id, linkId } = c.req.param();
      return c.json(
        await runRoute(
          deleteInitiativeResourceEffect({
            organizationId: c.get("organizationId"),
            userId: c.get("userId"),
            initiativeId: id,
            linkId,
          }),
        ),
      );
    },
  );

export default initiative;
