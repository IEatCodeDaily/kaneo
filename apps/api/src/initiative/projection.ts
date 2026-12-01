import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { areTablesEnabled } from "../data-table/require-tables-enabled";
import db from "../database";
import {
  initiativeProjectTable,
  initiativeResourceTable,
  initiativeTable,
  initiativeUpdateTable,
  projectTable,
  projectUpdateTable,
  teamTable,
  userTable,
} from "../database/schema";
import { RESOURCE_TABLE } from "../project/controllers/resources/shared";
import {
  addProgress,
  emptyProgress,
  getProjectsProgressMap,
  listProjectMilestonesMap,
} from "../project/project-projection";
import { areReposEnabled } from "../repo/require-repos-enabled";
import {
  getResourcePrivileges,
  listAccessibleResourceIds,
  privilegeAllows,
} from "../resource-access";

export const resourceTypes = ["board", "repo", "table"] as const;
export function initiativeResourceEnabled(
  organizationId: string,
  type: (typeof resourceTypes)[number],
) {
  if (type === "repo") return areReposEnabled(organizationId);
  if (type === "table") return areTablesEnabled(organizationId);
  return true;
}

export const resourceColumns = {
  board: "boardId",
  repo: "repoId",
  table: "tableId",
} as const;

export function initiativeUpdates(ids: string[]) {
  return db
    .select({
      id: initiativeUpdateTable.id,
      initiativeId: initiativeUpdateTable.initiativeId,
      content: initiativeUpdateTable.content,
      health: initiativeUpdateTable.health,
      createdAt: initiativeUpdateTable.createdAt,
      authorName: userTable.name,
    })
    .from(initiativeUpdateTable)
    .leftJoin(userTable, eq(initiativeUpdateTable.authorId, userTable.id))
    .where(inArray(initiativeUpdateTable.initiativeId, ids))
    .orderBy(
      desc(initiativeUpdateTable.createdAt),
      desc(initiativeUpdateTable.id),
    );
}

/**
 * The latest updates of the given projects, each with the project it is on.
 * The projects must already be the requester's visible ones.
 */
export function projectUpdatesOn(projects: Array<{ id: string }>) {
  const ids = projects.map(({ id }) => id);
  if (!ids.length) return Promise.resolve([]);
  // the newest two hundred: a page shows a stream, not an archive
  return db
    .select({
      id: projectUpdateTable.id,
      resourceId: projectUpdateTable.projectId,
      name: projectTable.name,
      slug: projectTable.slug,
      content: projectUpdateTable.content,
      health: projectUpdateTable.health,
      createdAt: projectUpdateTable.createdAt,
      authorName: userTable.name,
    })
    .from(projectUpdateTable)
    .innerJoin(projectTable, eq(projectUpdateTable.projectId, projectTable.id))
    .leftJoin(userTable, eq(projectUpdateTable.authorId, userTable.id))
    .where(inArray(projectUpdateTable.projectId, ids))
    .orderBy(desc(projectUpdateTable.createdAt), desc(projectUpdateTable.id))
    .limit(200)
    .then((rows) => rows.map((row) => ({ ...row, kind: "project" as const })));
}

export async function initiativeSummaries(
  organizationId: string,
  userId: string,
  includeArchived = false,
  id?: string,
) {
  const candidates = await db
    .select({
      initiative: initiativeTable,
      ownerName: userTable.name,
      // the page's header names the lead team; a team is not its id
      leadTeamName: teamTable.name,
    })
    .from(initiativeTable)
    .leftJoin(userTable, eq(initiativeTable.ownerId, userTable.id))
    .leftJoin(teamTable, eq(initiativeTable.leadTeamId, teamTable.id))
    .where(
      and(
        eq(initiativeTable.organizationId, organizationId),
        includeArchived ? undefined : isNull(initiativeTable.archivedAt),
        id ? eq(initiativeTable.id, id) : undefined,
      ),
    )
    .orderBy(asc(initiativeTable.name), asc(initiativeTable.id));
  const visible = new Set(
    await listAccessibleResourceIds({
      organizationId,
      userId,
      resourceType: "initiative",
      resourceIds: candidates.map(({ initiative }) => initiative.id),
    }),
  );
  if (!visible.size) return [];
  const ids = [...visible];
  const [memberships, updates] = await Promise.all([
    db
      .select({
        initiativeId: initiativeProjectTable.initiativeId,
        id: projectTable.id,
        name: projectTable.name,
        slug: projectTable.slug,
        summary: projectTable.summary,
        status: projectTable.status,
        priority: projectTable.priority,
        startDate: projectTable.startDate,
        targetDate: projectTable.targetDate,
        leadUserName: userTable.name,
        archivedAt: projectTable.archivedAt,
      })
      .from(initiativeProjectTable)
      .innerJoin(
        projectTable,
        eq(initiativeProjectTable.projectId, projectTable.id),
      )
      .leftJoin(userTable, eq(projectTable.leadUserId, userTable.id))
      .where(inArray(initiativeProjectTable.initiativeId, ids))
      .orderBy(asc(projectTable.name)),
    db
      .selectDistinctOn([initiativeUpdateTable.initiativeId], {
        initiativeId: initiativeUpdateTable.initiativeId,
        health: initiativeUpdateTable.health,
        createdAt: initiativeUpdateTable.createdAt,
      })
      .from(initiativeUpdateTable)
      .where(inArray(initiativeUpdateTable.initiativeId, ids))
      .orderBy(
        initiativeUpdateTable.initiativeId,
        desc(initiativeUpdateTable.createdAt),
        desc(initiativeUpdateTable.id),
      ),
  ]);
  const projectPrivileges = await getResourcePrivileges({
    organizationId,
    userId,
    resourceType: "project",
    resourceIds: memberships.map(({ id }) => id),
  });
  const projects = memberships.flatMap((row) => {
    const viewerPrivilege = projectPrivileges.get(row.id) ?? "none";
    return privilegeAllows(viewerPrivilege, "view")
      ? [{ ...row, viewerPrivilege }]
      : [];
  });
  const projectIds = projects.map(({ id }) => id);
  // what each project holds, from the loaders the Project page uses: one visible-board pass for all of them
  const progress = projectIds.length
    ? await getProjectsProgressMap(organizationId, projectIds, userId)
    : new Map();
  const milestones = projectIds.length
    ? await listProjectMilestonesMap(organizationId, projectIds, userId)
    : new Map();
  const health = projectIds.length
    ? await db
        .selectDistinctOn([projectUpdateTable.projectId], {
          id: projectUpdateTable.projectId,
          health: projectUpdateTable.health,
        })
        .from(projectUpdateTable)
        .where(inArray(projectUpdateTable.projectId, projectIds))
        .orderBy(
          projectUpdateTable.projectId,
          desc(projectUpdateTable.createdAt),
          desc(projectUpdateTable.id),
        )
    : [];
  const byProject = new Map(health.map((row) => [row.id, row.health]));
  const byInitiative = new Map(updates.map((row) => [row.initiativeId, row]));
  return candidates
    .filter(({ initiative }) => visible.has(initiative.id))
    .map(({ initiative, ownerName, leadTeamName }) => {
      const included = projects
        .filter((row) => row.initiativeId === initiative.id)
        .map((row) => ({
          ...row,
          health: byProject.get(row.id) ?? null,
          leadUserName: row.leadUserName ?? null,
          progress: progress.get(row.id) ?? emptyProgress,
          milestones: milestones.get(row.id) ?? [],
        }));
      const active = included.filter(
        (row) => !row.archivedAt && row.status === "started",
      );
      const held = included.flatMap((row) => row.milestones);
      return {
        ...initiative,
        ownerName,
        leadTeamName: leadTeamName ?? null,
        latestUpdate: byInitiative.get(initiative.id) ?? null,
        projects: included,
        rollup: {
          total: included.length,
          completed: included.filter((row) => row.status === "completed")
            .length,
          active: active.length,
          atRisk: active.filter(
            (row) => row.health === "at-risk" || row.health === "off-track",
          ).length,
          tickets: addProgress(included.map((row) => row.progress)),
          milestones: {
            completed: held.filter((row) => row.completedAt).length,
            total: held.length,
          },
        },
      };
    });
}

/**
 * The initiative each of the given projects belongs to, keyed by project, when
 * the requester may see it. It is the project page's path, and the name the
 * digest gives a project's row. A project is in at most one initiative.
 */
export async function projectInitiatives(
  organizationId: string,
  projectIds: string[],
  userId: string,
) {
  const byProject = new Map<
    string,
    { id: string; name: string; slug: string }
  >();
  if (!projectIds.length) return byProject;
  const rows = await db
    .select({
      projectId: initiativeProjectTable.projectId,
      id: initiativeTable.id,
      name: initiativeTable.name,
      slug: initiativeTable.slug,
    })
    .from(initiativeProjectTable)
    .innerJoin(
      initiativeTable,
      eq(initiativeProjectTable.initiativeId, initiativeTable.id),
    )
    .where(
      and(
        inArray(initiativeProjectTable.projectId, projectIds),
        eq(initiativeTable.organizationId, organizationId),
      ),
    );
  const visible = new Set(
    await listAccessibleResourceIds({
      organizationId,
      userId,
      resourceType: "initiative",
      resourceIds: [...new Set(rows.map((row) => row.id))],
    }),
  );
  for (const row of rows) {
    if (visible.has(row.id)) {
      byProject.set(row.projectId, {
        id: row.id,
        name: row.name,
        slug: row.slug,
      });
    }
  }
  return byProject;
}

/** The initiative one project belongs to, when the requester may see it. */
export async function projectInitiative(
  organizationId: string,
  projectId: string,
  userId: string,
) {
  return (
    (await projectInitiatives(organizationId, [projectId], userId)).get(
      projectId,
    ) ?? null
  );
}

export async function initiativeResources(
  organizationId: string,
  userId: string,
  initiativeId: string,
) {
  const links = await db
    .select()
    .from(initiativeResourceTable)
    .where(eq(initiativeResourceTable.initiativeId, initiativeId))
    .orderBy(initiativeResourceTable.createdAt, initiativeResourceTable.id);
  return (
    await Promise.all(
      resourceTypes.map(async (resourceType) => {
        const column = resourceColumns[resourceType];
        const ids = links.flatMap((row) => (row[column] ? [row[column]] : []));
        if (
          !ids.length ||
          !(await initiativeResourceEnabled(organizationId, resourceType))
        )
          return [];
        const visible = await listAccessibleResourceIds({
          organizationId,
          userId,
          resourceType,
          resourceIds: ids,
        });
        if (!visible.length) return [];
        const table = RESOURCE_TABLE[resourceType];
        const resources = await db
          .select({ id: table.id, name: table.name, slug: table.slug })
          .from(table)
          .where(
            and(
              eq(table.organizationId, organizationId),
              inArray(table.id, visible),
            ),
          );
        const byId = new Map(resources.map((row) => [row.id, row]));
        return links.flatMap(
          ({ id, relationship, note, [column]: resourceId }) => {
            const resource = resourceId && byId.get(resourceId);
            return resource
              ? [
                  {
                    id,
                    resourceId: resource.id,
                    name: resource.name,
                    slug: resource.slug,
                    resourceType,
                    relationship,
                    note,
                  },
                ]
              : [];
          },
        );
      }),
    )
  ).flat();
}
