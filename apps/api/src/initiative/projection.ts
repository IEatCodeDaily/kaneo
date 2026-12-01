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
  userTable,
} from "../database/schema";
import { RESOURCE_TABLE } from "../project/controllers/resources/shared";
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

export async function initiativeSummaries(
  organizationId: string,
  userId: string,
  includeArchived = false,
  id?: string,
) {
  const candidates = await db
    .select({ initiative: initiativeTable, ownerName: userTable.name })
    .from(initiativeTable)
    .leftJoin(userTable, eq(initiativeTable.ownerId, userTable.id))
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
        status: projectTable.status,
        archivedAt: projectTable.archivedAt,
      })
      .from(initiativeProjectTable)
      .innerJoin(
        projectTable,
        eq(initiativeProjectTable.projectId, projectTable.id),
      )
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
    .map(({ initiative, ownerName }) => {
      const included = projects
        .filter((row) => row.initiativeId === initiative.id)
        .map((row) => ({ ...row, health: byProject.get(row.id) ?? null }));
      const active = included.filter(
        (row) => !row.archivedAt && row.status === "started",
      );
      return {
        ...initiative,
        ownerName,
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
        },
      };
    });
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
