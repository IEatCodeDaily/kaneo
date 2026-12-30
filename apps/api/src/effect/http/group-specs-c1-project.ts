import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import * as v from "valibot";
import db from "../../database";
import { organizationMemberTable, projectTable } from "../../database/schema";
import { HTTPException } from "../../http-exception";
import { addProjectTicketEffect } from "../../project/controllers/add-project-ticket";
import { archiveProjectEffect } from "../../project/controllers/archive-project";
import { assignProjectTicketMilestoneEffect } from "../../project/controllers/assign-project-ticket-milestone";
import { completeProjectMilestoneEffect } from "../../project/controllers/complete-project-milestone";
import { createProjectControllerEffect } from "../../project/controllers/create-project";
import { createProjectMilestoneEffect } from "../../project/controllers/create-project-milestone";
import { createProjectUpdateControllerEffect } from "../../project/controllers/create-project-update";
import { deleteProjectMilestoneEffect } from "../../project/controllers/delete-project-milestone";
import { deleteProjectUpdateControllerEffect } from "../../project/controllers/delete-project-update";
import { getProjectEffect } from "../../project/controllers/get-project";
import { listProjectLedgerEffect } from "../../project/controllers/list-project-ledger";
import { listProjectMilestonesCtrlEffect } from "../../project/controllers/list-project-milestones";
import { listProjectSidebarEffect } from "../../project/controllers/list-project-sidebar";
import { listProjectTicketsCtrlEffect } from "../../project/controllers/list-project-tickets";
import { listProjectUpdatesControllerEffect } from "../../project/controllers/list-project-updates";
import { removeProjectTicketEffect } from "../../project/controllers/remove-project-ticket";
import { renameProjectSlugControllerEffect } from "../../project/controllers/rename-project-slug";
import { reopenProjectMilestoneEffect } from "../../project/controllers/reopen-project-milestone";
import { resolveProjectEffect } from "../../project/controllers/resolve-project";
import { createProjectResourceLinkEffect } from "../../project/controllers/resources/create-project-resource-link";
import { deleteProjectResourceLinkEffect } from "../../project/controllers/resources/delete-project-resource-link";
import { listProjectResourcesEffect } from "../../project/controllers/resources/list-project-resources";
import { updateProjectResourceLinkEffect } from "../../project/controllers/resources/update-project-resource-link";
import { unarchiveProjectEffect } from "../../project/controllers/unarchive-project";
import { updateProjectEffect } from "../../project/controllers/update-project";
import { updateProjectMilestoneEffect } from "../../project/controllers/update-project-milestone";
import { updateProjectUpdateControllerEffect } from "../../project/controllers/update-project-update";
import {
  projectResourceRelationshipSchema,
  projectResourceTypeSchema,
} from "../../project/project-resource-projection";
import { requireResourcePrivilege } from "../../resource-access";
import { requireOrganizationPermission } from "../../utils/require-organization-permission";
import { checked } from "./contract-guard";
import type { GroupSpec } from "./group-factory";
import type { WireEndpointConfig } from "./wire-executor";

// KFL-438 C1: project/index.ts registration order. DELETE /:id/resources/:linkId
// runs on the Effect face too: the core is awaited and emptyResponse replays the
// hono face's bare new Response(null, {status: 204}).
type Sources = WireEndpointConfig["orgSources"];
const fromQuery: Sources = [{ type: "query", key: "organizationId" }];
const fromBody: Sources = [{ type: "body", key: "organizationId" }];
const fromProject: Sources = [
  { type: "lookup", resource: "project", idKey: "id" },
];
const read = { project: ["read"] };
const update = { project: ["update"] };
const next = () => Promise.resolve();

// Keep the second permission check separate, after project:update. Combining
// the maps changes which denial wins for a scoped API key.
const taskPermission = requireOrganizationPermission({ task: ["update"] });
const requireTaskUpdate: NonNullable<WireEndpointConfig["probe"]> = ({
  context,
}) => taskPermission(context, next);

// Milestones replace organizationAccess entirely. Run both middleware steps
// in the post-validation probe, outside runRoute, so DB failures still go to
// handleAppError and membership is mandatory even for instance admins.
function projectPrivilege(
  required: "view" | "edit",
): NonNullable<WireEndpointConfig["probe"]> {
  const permission = requireOrganizationPermission(
    required === "view" ? read : update,
  );
  return async ({ params, userId, context }) => {
    const projectId = params.id ?? "";
    const [project] = await db
      .select({ organizationId: projectTable.organizationId })
      .from(projectTable)
      .where(eq(projectTable.id, projectId))
      .limit(1);
    const [membership] = project
      ? await db
          .select({ id: organizationMemberTable.id })
          .from(organizationMemberTable)
          .where(
            and(
              eq(
                organizationMemberTable.organizationId,
                project.organizationId,
              ),
              eq(organizationMemberTable.userId, userId),
            ),
          )
          .limit(1)
      : [];
    const allowed =
      membership &&
      project &&
      (await requireResourcePrivilege({
        organizationId: project.organizationId,
        resourceType: "project",
        resourceId: projectId,
        userId,
        required,
      }));
    if (!allowed)
      throw new HTTPException(404, { message: "Project not found" });
    context.set("organizationId", project.organizationId);
    await permission(context, next);
  };
}

const optionalNullableString = v.optional(v.nullable(v.string()));
const createSchema = v.object({
  organizationId: v.string(),
  name: v.string(),
  summary: v.string(),
  leadUserId: v.string(),
  leadTeamId: optionalNullableString,
  slug: v.optional(v.string()),
  status: v.optional(v.string()),
  priority: optionalNullableString,
  icon: optionalNullableString,
  color: optionalNullableString,
  description: optionalNullableString,
  successCriteria: optionalNullableString,
  startDate: optionalNullableString,
  targetDate: optionalNullableString,
});
const editSchema = v.object({
  name: v.string(),
  summary: v.string(),
  status: v.string(),
  priority: v.nullable(v.string()),
  icon: v.nullable(v.string()),
  color: v.nullable(v.string()),
  description: v.nullable(v.string()),
  successCriteria: v.nullable(v.string()),
  leadUserId: v.string(),
  leadTeamId: v.nullable(v.string()),
  startDate: v.nullable(v.string()),
  targetDate: v.nullable(v.string()),
  orgPrivilege: v.nullable(
    v.picklist(["none", "view", "edit", "manage"] as const),
  ),
});
const ticketSchema = v.object({
  taskId: v.string(),
  rank: v.optional(v.number()),
  projectMilestoneId: v.optional(v.nullable(v.string())),
});
const linkEditSchema = v.object({
  relationship: projectResourceRelationshipSchema,
  label: v.optional(v.nullable(v.string())),
  note: v.optional(v.nullable(v.string())),
  rank: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
});
const linkSchema = v.object({
  resourceType: projectResourceTypeSchema,
  resourceId: v.string(),
  ...linkEditSchema.entries,
});
const milestoneSchema = v.object({
  name: v.string(),
  description: optionalNullableString,
  targetDate: optionalNullableString,
  rank: v.optional(v.number()),
});
const milestoneEditSchema = v.object({
  ...milestoneSchema.entries,
  rank: v.number(),
});
const updateSchema = v.object({
  content: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(65535)),
  health: v.picklist(["on-track", "at-risk", "off-track"]),
});

export const projectSpec: GroupSpec = {
  id: "project",
  prefix: "/api/project",
  endpoints: [
    checked<"GET", "/project/sidebar">()({
      id: "listProjectSidebar",
      method: "GET",
      path: "/sidebar",
      querySchema: v.object({ organizationId: v.string() }),
      orgSources: fromQuery,
      permission: read,
      core: ({ organizationId, userId }) =>
        listProjectSidebarEffect(organizationId, userId),
    }),
    checked<"GET", "/project">()({
      id: "listProjectLedger",
      method: "GET",
      path: "/",
      querySchema: v.object({
        organizationId: v.string(),
        includeArchived: v.optional(v.string()),
      }),
      orgSources: fromQuery,
      permission: read,
      core: ({ organizationId, userId, query }) =>
        listProjectLedgerEffect(
          organizationId,
          userId,
          query.includeArchived === "true",
        ),
    }),
    checked<"POST", "/project">()({
      id: "createProject",
      method: "POST",
      path: "/",
      bodySchema: createSchema,
      orgSources: fromBody,
      permission: { project: ["create"] },
      core: ({ organizationId, userId, body }) =>
        createProjectControllerEffect({
          ...(body as v.InferOutput<typeof createSchema>),
          organizationId,
          createdBy: userId,
        }),
    }),
    checked<"GET", "/project/resolve">()({
      id: "resolveProject",
      method: "GET",
      path: "/resolve",
      querySchema: v.object({ organizationId: v.string(), slug: v.string() }),
      orgSources: fromQuery,
      permission: read,
      core: ({ organizationId, userId, query }) =>
        resolveProjectEffect(organizationId, query.slug as string, userId),
    }),
    checked<"GET", "/project/:id">()({
      id: "getProject",
      method: "GET",
      path: "/:id",
      orgSources: fromProject,
      permission: read,
      core: ({ params, organizationId, userId }) =>
        getProjectEffect(organizationId, params.id ?? "", userId),
    }),
    checked<"PUT", "/project/:id">()({
      id: "updateProject",
      method: "PUT",
      path: "/:id",
      bodySchema: editSchema,
      orgSources: fromProject,
      permission: update,
      core: ({ params, organizationId, userId, body }) =>
        updateProjectEffect(params.id ?? "", {
          organizationId,
          updatedBy: userId,
          ...(body as v.InferOutput<typeof editSchema>),
        }),
    }),
    checked<"PUT", "/project/:id/slug">()({
      id: "renameProjectSlug",
      method: "PUT",
      path: "/:id/slug",
      bodySchema: v.object({ slug: v.string() }),
      orgSources: fromProject,
      permission: update,
      core: ({ params, organizationId, userId, body }) =>
        renameProjectSlugControllerEffect(
          params.id ?? "",
          organizationId,
          body.slug as string,
          userId,
        ),
    }),
    checked<"PUT", "/project/:id/archive">()({
      id: "archiveProject",
      method: "PUT",
      path: "/:id/archive",
      orgSources: fromProject,
      permission: update,
      core: ({ params, organizationId, userId }) =>
        archiveProjectEffect(params.id ?? "", organizationId, userId),
    }),
    checked<"PUT", "/project/:id/unarchive">()({
      id: "unarchiveProject",
      method: "PUT",
      path: "/:id/unarchive",
      orgSources: fromProject,
      permission: update,
      core: ({ params, organizationId, userId }) =>
        unarchiveProjectEffect(params.id ?? "", organizationId, userId),
    }),
    checked<"GET", "/project/:id/tickets">()({
      id: "listProjectTickets",
      method: "GET",
      path: "/:id/tickets",
      orgSources: fromProject,
      permission: read,
      core: ({ params, organizationId, userId }) =>
        listProjectTicketsCtrlEffect(organizationId, params.id ?? "", userId),
    }),
    checked<"POST", "/project/:id/tickets">()({
      id: "addProjectTicket",
      method: "POST",
      path: "/:id/tickets",
      bodySchema: ticketSchema,
      orgSources: fromProject,
      permission: update,
      probe: requireTaskUpdate,
      core: ({ params, userId, body }) => {
        const { taskId, rank, projectMilestoneId } = body as v.InferOutput<
          typeof ticketSchema
        >;
        return addProjectTicketEffect({
          projectId: params.id ?? "",
          taskId,
          rank,
          projectMilestoneId,
          userId,
        });
      },
    }),
    checked<"DELETE", "/project/:id/tickets/:taskId">()({
      id: "removeProjectTicket",
      method: "DELETE",
      path: "/:id/tickets/:taskId",
      orgSources: fromProject,
      permission: update,
      probe: requireTaskUpdate,
      core: ({ params, userId }) =>
        Effect.as(
          removeProjectTicketEffect({
            projectId: params.id ?? "",
            taskId: params.taskId ?? "",
            userId,
          }),
          { ok: true } as const,
        ),
    }),
    checked<"GET", "/project/:id/resources">()({
      id: "listProjectResources",
      method: "GET",
      path: "/:id/resources",
      orgSources: fromProject,
      permission: read,
      core: ({ params, organizationId, userId }) =>
        listProjectResourcesEffect(organizationId, params.id ?? "", userId),
    }),
    checked<"POST", "/project/:id/resources">()({
      id: "createProjectResourceLink",
      method: "POST",
      path: "/:id/resources",
      bodySchema: linkSchema,
      orgSources: fromProject,
      permission: update,
      core: ({ params, organizationId, userId, body }) =>
        createProjectResourceLinkEffect({
          organizationId,
          projectId: params.id ?? "",
          userId,
          ...(body as v.InferOutput<typeof linkSchema>),
        }),
    }),
    checked<"PUT", "/project/:id/resources/:linkId">()({
      id: "updateProjectResourceLink",
      method: "PUT",
      path: "/:id/resources/:linkId",
      bodySchema: linkEditSchema,
      orgSources: fromProject,
      permission: update,
      core: ({ params, organizationId, userId, body }) =>
        updateProjectResourceLinkEffect({
          organizationId,
          projectId: params.id ?? "",
          linkId: params.linkId ?? "",
          userId,
          ...(body as v.InferOutput<typeof linkEditSchema>),
        }),
    }),
    {
      id: "deleteProjectResourceLink",
      method: "DELETE",
      path: "/:id/resources/:linkId",
      orgSources: fromProject,
      permission: update,
      // The hono handler awaits the core and returns a bare
      // new Response(null, {status: 204}); the executor's emptyResponse
      // hook replays that exact empty success.
      emptyResponse: true,
      core: ({ params, organizationId, userId }) =>
        deleteProjectResourceLinkEffect({
          organizationId,
          projectId: params.id ?? "",
          linkId: params.linkId ?? "",
          userId,
        }),
    },
    checked<"GET", "/project/:id/milestones">()({
      id: "listProjectMilestones",
      method: "GET",
      path: "/:id/milestones",
      orgSources: [],
      orgAccess: false,
      probe: projectPrivilege("view"),
      core: ({ params, organizationId, userId }) =>
        listProjectMilestonesCtrlEffect(
          organizationId,
          params.id ?? "",
          userId,
        ),
    }),
    checked<"POST", "/project/:id/milestones">()({
      id: "createProjectMilestone",
      method: "POST",
      path: "/:id/milestones",
      bodySchema: milestoneSchema,
      orgSources: [],
      orgAccess: false,
      probe: projectPrivilege("edit"),
      core: ({ params, organizationId, userId, body }) =>
        createProjectMilestoneEffect(
          organizationId,
          params.id ?? "",
          userId,
          body as v.InferOutput<typeof milestoneSchema>,
        ),
    }),
    checked<"PUT", "/project/:id/milestones/:milestoneId">()({
      id: "updateProjectMilestone",
      method: "PUT",
      path: "/:id/milestones/:milestoneId",
      bodySchema: milestoneEditSchema,
      orgSources: [],
      orgAccess: false,
      probe: projectPrivilege("edit"),
      core: ({ params, organizationId, userId, body }) =>
        updateProjectMilestoneEffect(
          organizationId,
          params.id ?? "",
          params.milestoneId ?? "",
          userId,
          body as v.InferOutput<typeof milestoneEditSchema>,
        ),
    }),
    checked<"DELETE", "/project/:id/milestones/:milestoneId">()({
      id: "deleteProjectMilestone",
      method: "DELETE",
      path: "/:id/milestones/:milestoneId",
      orgSources: [],
      orgAccess: false,
      probe: projectPrivilege("edit"),
      core: ({ params, organizationId }) =>
        Effect.as(
          deleteProjectMilestoneEffect(
            organizationId,
            params.id ?? "",
            params.milestoneId ?? "",
          ),
          { ok: true } as const,
        ),
    }),
    checked<"PUT", "/project/:id/milestones/:milestoneId/complete">()({
      id: "completeProjectMilestone",
      method: "PUT",
      path: "/:id/milestones/:milestoneId/complete",
      orgSources: [],
      orgAccess: false,
      probe: projectPrivilege("edit"),
      core: ({ params, organizationId, userId }) =>
        completeProjectMilestoneEffect(
          organizationId,
          params.id ?? "",
          params.milestoneId ?? "",
          userId,
        ),
    }),
    checked<"PUT", "/project/:id/milestones/:milestoneId/reopen">()({
      id: "reopenProjectMilestone",
      method: "PUT",
      path: "/:id/milestones/:milestoneId/reopen",
      orgSources: [],
      orgAccess: false,
      probe: projectPrivilege("edit"),
      core: ({ params, organizationId, userId }) =>
        reopenProjectMilestoneEffect(
          organizationId,
          params.id ?? "",
          params.milestoneId ?? "",
          userId,
        ),
    }),
    checked<"PUT", "/project/:id/tickets/:taskId">()({
      id: "assignProjectTicketMilestone",
      method: "PUT",
      path: "/:id/tickets/:taskId",
      bodySchema: v.object({ projectMilestoneId: v.nullable(v.string()) }),
      orgSources: fromProject,
      permission: update,
      probe: requireTaskUpdate,
      core: ({ params, organizationId, userId, body }) =>
        assignProjectTicketMilestoneEffect(
          organizationId,
          params.id ?? "",
          params.taskId ?? "",
          body.projectMilestoneId as string | null,
          userId,
        ),
    }),
    checked<"GET", "/project/:id/updates">()({
      id: "listProjectUpdates",
      method: "GET",
      path: "/:id/updates",
      orgSources: fromProject,
      permission: read,
      core: ({ params, organizationId, userId }) =>
        listProjectUpdatesControllerEffect({
          organizationId,
          projectId: params.id ?? "",
          userId,
        }),
    }),
    checked<"POST", "/project/:id/updates">()({
      id: "createProjectUpdate",
      method: "POST",
      path: "/:id/updates",
      bodySchema: updateSchema,
      orgSources: fromProject,
      core: ({ params, organizationId, userId, body }) =>
        createProjectUpdateControllerEffect({
          organizationId,
          projectId: params.id ?? "",
          userId,
          body: body as v.InferOutput<typeof updateSchema>,
        }),
    }),
    checked<"PUT", "/project/:id/updates/:updateId">()({
      id: "updateProjectUpdate",
      method: "PUT",
      path: "/:id/updates/:updateId",
      bodySchema: updateSchema,
      orgSources: fromProject,
      core: ({ params, organizationId, userId, body }) =>
        updateProjectUpdateControllerEffect({
          organizationId,
          projectId: params.id ?? "",
          updateId: params.updateId ?? "",
          userId,
          body: body as v.InferOutput<typeof updateSchema>,
        }),
    }),
    checked<"DELETE", "/project/:id/updates/:updateId">()({
      id: "deleteProjectUpdate",
      method: "DELETE",
      path: "/:id/updates/:updateId",
      orgSources: fromProject,
      core: ({ params, organizationId, userId }) =>
        deleteProjectUpdateControllerEffect({
          organizationId,
          projectId: params.id ?? "",
          updateId: params.updateId ?? "",
          userId,
        }),
    }),
  ],
};
