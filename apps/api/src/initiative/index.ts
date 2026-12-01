import { and, asc, eq, isNull, notExists } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono-openapi";
import * as v from "valibot";
import db from "../database";
import {
  INITIATIVE_STATUSES,
  initiativeProjectTable,
  initiativeResourceTable,
  initiativeSlugTable,
  initiativeTable,
  initiativeUpdateTable,
  projectTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  findResourceByType,
  isUniqueViolation,
} from "../project/controllers/resources/shared";
import { validateProjectLeads } from "../project/validate-project-leads";
import {
  getResourcePrivilege,
  getResourcePrivileges,
  privilegeAllows,
  requireResourcePrivilege,
} from "../resource-access";
import { VALID_PRIORITIES } from "../task/validate-task-fields";
import { organizationAccess } from "../utils/organization-access-middleware";
import { requireOrganizationPermission } from "../utils/require-organization-permission";
import { slugifyResourceName } from "../utils/slug";
import { workDigest } from "./digest";
import {
  initiativeResourceEnabled,
  initiativeResources,
  initiativeSummaries,
  initiativeUpdates,
  projectUpdatesOn,
  resourceColumns,
  resourceTypes,
} from "./projection";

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
const notFound = () =>
  new HTTPException(404, { message: "Initiative not found" });
const parentWhere = (organizationId: string, id: string) =>
  and(
    eq(initiativeTable.organizationId, organizationId),
    eq(initiativeTable.id, id),
  );

async function guard(
  organizationId: string,
  userId: string,
  id: string,
  required: "view" | "edit" | "manage",
  allowArchived = false,
) {
  const [row] = await db
    .select()
    .from(initiativeTable)
    .where(parentWhere(organizationId, id));
  if (!row) throw notFound();
  const privilege = await getResourcePrivilege({
    organizationId,
    userId,
    resourceType: "initiative",
    resourceId: id,
  });
  if (!privilegeAllows(privilege, required)) throw notFound();
  if (row.archivedAt && required !== "view" && !allowArchived)
    throw new HTTPException(409, {
      message: "Restore the initiative before editing it",
    });
  return { row, privilege };
}

async function detail(organizationId: string, userId: string, id: string) {
  const { privilege } = await guard(organizationId, userId, id, "view");
  const [[summary], own, resources] = await Promise.all([
    initiativeSummaries(organizationId, userId, true, id),
    initiativeUpdates([id]),
    initiativeResources(organizationId, userId, id),
  ]);
  if (!summary) throw notFound();
  // one stream for the page: the initiative's own updates and those of the projects it
  // holds, newest first, each saying what it is on. `summary.projects` holds only
  // projects the requester may see, so a hidden project's updates never reach the stream.
  const updates = [
    ...own.map((row) => ({
      id: row.id,
      kind: "initiative" as const,
      resourceId: row.initiativeId,
      name: summary.name,
      slug: summary.slug,
      content: row.content,
      health: row.health,
      createdAt: row.createdAt,
      authorName: row.authorName,
    })),
    ...(await projectUpdatesOn(summary.projects)),
  ].sort(
    (a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id),
  );
  return {
    ...summary,
    updates,
    resources,
    viewerPrivilege: privilege,
  };
}

async function projectForLink(
  organizationId: string,
  userId: string,
  projectId: string,
) {
  const [row] = await db
    .select({ id: projectTable.id, archivedAt: projectTable.archivedAt })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.organizationId, organizationId),
        eq(projectTable.id, projectId),
      ),
    );
  if (
    !row ||
    !(await requireResourcePrivilege({
      organizationId,
      userId,
      resourceType: "project",
      resourceId: projectId,
      required: "edit",
    }))
  )
    throw new HTTPException(404, { message: "Project not found" });
  return row;
}

const changed = (organizationId: string) =>
  publishEvent("initiative.changed", { organizationId });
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
  .get("/resolve/:slug", scope, member, read, async (c) => {
    const organizationId = c.get("organizationId");
    const [alias] = await db
      .select({ id: initiativeSlugTable.initiativeId })
      .from(initiativeSlugTable)
      .where(
        and(
          eq(initiativeSlugTable.organizationId, organizationId),
          eq(initiativeSlugTable.slug, c.req.param("slug").toLowerCase()),
        ),
      );
    if (!alias) throw notFound();
    return c.json(await detail(organizationId, c.get("userId"), alias.id));
  })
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
      const userId = c.get("userId");
      await validateProjectLeads({
        organizationId,
        leadUserId: body.ownerId,
        leadTeamId: body.leadTeamId,
      });
      const base =
        slugifyResourceName(body.name).slice(0, 59).replace(/-+$/, "") ||
        "initiative";
      for (let i = 0; i < 50; i++) {
        const canonical = requested ?? (i === 0 ? base : `${base}-${i + 1}`);
        try {
          const row = await db.transaction(async (tx) => {
            const [created] = await tx
              .insert(initiativeTable)
              .values({
                ...body,
                slug: canonical,
                organizationId,
                createdBy: userId,
              })
              .returning();
            await tx.insert(initiativeSlugTable).values({
              organizationId,
              slug: canonical,
              initiativeId: created.id,
            });
            return created;
          });
          await changed(organizationId);
          return c.json(row);
        } catch (e) {
          if (!isUniqueViolation(e)) throw e;
          if (requested) break;
        }
      }
      throw new HTTPException(409, {
        message: "Initiative slug is already in use",
      });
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
      const organizationId = c.get("organizationId");
      const userId = c.get("userId");
      const id = c.req.param("id");
      const { row } = await guard(
        organizationId,
        userId,
        id,
        archived === undefined ? "edit" : "manage",
        archived === false,
      );
      if (body.ownerId !== undefined || body.leadTeamId) {
        await validateProjectLeads({
          organizationId,
          leadUserId: body.ownerId ?? row.ownerId ?? userId,
          leadTeamId: body.leadTeamId,
        });
      }
      const updated = await db.transaction(async (tx) => {
        if (body.slug !== undefined) {
          const { slug } = body;
          await tx
            .insert(initiativeSlugTable)
            .values({ organizationId, initiativeId: id, slug })
            .onConflictDoNothing();
          const [alias] = await tx
            .select({ id: initiativeSlugTable.initiativeId })
            .from(initiativeSlugTable)
            .where(
              and(
                eq(initiativeSlugTable.organizationId, organizationId),
                eq(initiativeSlugTable.slug, slug),
              ),
            );
          if (alias?.id !== id)
            throw new HTTPException(409, {
              message: "Initiative slug is already in use",
            });
        }
        const [next] = await tx
          .update(initiativeTable)
          .set({
            ...body,
            ...(archived === undefined
              ? {}
              : {
                  archivedAt: archived ? new Date() : null,
                  archivedBy: archived ? userId : null,
                }),
            updatedAt: new Date(),
          })
          .where(parentWhere(organizationId, id))
          .returning();
        return next;
      });
      await changed(organizationId);
      return c.json(updated);
    },
  )
  .get("/:id/eligible-projects", scope, member, readAndUpdate, async (c) => {
    const organizationId = c.get("organizationId");
    const userId = c.get("userId");
    await guard(organizationId, userId, c.req.param("id"), "edit");
    const projects = await db
      .select({ id: projectTable.id, name: projectTable.name })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.organizationId, organizationId),
          isNull(projectTable.archivedAt),
          notExists(
            db
              .select({ id: initiativeProjectTable.projectId })
              .from(initiativeProjectTable)
              .where(eq(initiativeProjectTable.projectId, projectTable.id)),
          ),
        ),
      )
      .orderBy(asc(projectTable.name), asc(projectTable.id));
    const privileges = await getResourcePrivileges({
      organizationId,
      userId,
      resourceType: "project",
      resourceIds: projects.map(({ id }) => id),
    });
    return c.json(
      projects.filter(({ id }) =>
        privilegeAllows(privileges.get(id) ?? "none", "edit"),
      ),
    );
  })
  .put(
    "/:id/projects",
    scope,
    member,
    update,
    validator("json", v.object({ projectId: requiredText(128) })),
    async (c) => {
      const organizationId = c.get("organizationId");
      const userId = c.get("userId");
      const initiativeId = c.req.param("id");
      const { projectId } = c.req.valid("json");
      await guard(organizationId, userId, initiativeId, "edit");
      if ((await projectForLink(organizationId, userId, projectId)).archivedAt)
        throw new HTTPException(409, {
          message: "Cannot include an archived project",
        });
      await db
        .insert(initiativeProjectTable)
        .values({ organizationId, initiativeId, projectId, addedBy: userId })
        .onConflictDoNothing();
      const [link] = await db
        .select({ initiativeId: initiativeProjectTable.initiativeId })
        .from(initiativeProjectTable)
        .where(eq(initiativeProjectTable.projectId, projectId));
      if (link?.initiativeId !== initiativeId)
        throw new HTTPException(409, {
          message: "Project already belongs to an initiative",
        });
      await changed(organizationId);
      return c.json({ ok: true });
    },
  )
  .delete("/:id/projects/:projectId", scope, member, update, async (c) => {
    const organizationId = c.get("organizationId");
    const userId = c.get("userId");
    const { id, projectId } = c.req.param();
    await guard(organizationId, userId, id, "edit");
    await projectForLink(organizationId, userId, projectId);
    await db
      .delete(initiativeProjectTable)
      .where(
        and(
          eq(initiativeProjectTable.initiativeId, id),
          eq(initiativeProjectTable.projectId, projectId),
        ),
      );
    await changed(organizationId);
    return c.json({ ok: true });
  })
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
      const organizationId = c.get("organizationId");
      const userId = c.get("userId");
      const initiativeId = c.req.param("id");
      await guard(organizationId, userId, initiativeId, "edit");
      const [row] = await db
        .insert(initiativeUpdateTable)
        .values({ ...c.req.valid("json"), initiativeId, authorId: userId })
        .returning();
      await changed(organizationId);
      return c.json(row);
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
      const organizationId = c.get("organizationId");
      const userId = c.get("userId");
      const initiativeId = c.req.param("id");
      const { resourceType, resourceId, relationship, note } =
        c.req.valid("json");
      await guard(organizationId, userId, initiativeId, "edit");
      if (
        !(await initiativeResourceEnabled(organizationId, resourceType)) ||
        !(await findResourceByType(organizationId, resourceType, resourceId)) ||
        !(await requireResourcePrivilege({
          organizationId,
          userId,
          resourceType,
          resourceId,
          required: "view",
        }))
      )
        throw new HTTPException(404, { message: "Resource not found" });
      const [row] = await db
        .insert(initiativeResourceTable)
        .values({
          initiativeId,
          [resourceColumns[resourceType]]: resourceId,
          relationship,
          note,
          createdBy: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!row)
        throw new HTTPException(409, { message: "Resource is already linked" });
      await changed(organizationId);
      return c.json(row);
    },
  )
  .delete("/:id/resources/:linkId", scope, member, update, async (c) => {
    const organizationId = c.get("organizationId");
    const userId = c.get("userId");
    const { id, linkId } = c.req.param();
    await guard(organizationId, userId, id, "edit");
    if (
      !(await initiativeResources(organizationId, userId, id)).some(
        (r) => r.id === linkId,
      )
    )
      throw new HTTPException(404, { message: "Resource not found" });
    await db
      .delete(initiativeResourceTable)
      .where(
        and(
          eq(initiativeResourceTable.initiativeId, id),
          eq(initiativeResourceTable.id, linkId),
        ),
      );
    await changed(organizationId);
    return c.json({ ok: true });
  });

export default initiative;
