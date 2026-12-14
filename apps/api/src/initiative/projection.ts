import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { Effect } from "effect";
import {
  areTablesEnabled,
  areTablesEnabledEffect,
} from "../data-table/require-tables-enabled";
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
import { Database } from "../database/service";
import { RESOURCE_TABLE } from "../project/controllers/resources/shared";
import {
  addProgress,
  emptyProgress,
  getProjectsProgressMap,
  listProjectMilestonesMap,
} from "../project/project-projection";
import { areReposEnabledEffect } from "../repo/require-repos-enabled";
import {
  getResourcePrivileges,
  listAccessibleResourceIds,
  privilegeAllows,
} from "../resource-access";

export const resourceTypes = ["board", "repo", "table"] as const;
/**
 * Board is always on; the table gate is a sync env/DB flag; the REPO gate is
 * async (moved to the `areReposEnabledEffect` twin at call sites — returning
 * the Promise here made the filter permanently truthy).
 */
export function initiativeResourceEnabled(
  organizationId: string,
  type: (typeof resourceTypes)[number],
) {
  if (type === "repo") return true; // superseded by areReposEnabledEffect
  if (type === "table") return areTablesEnabled(organizationId);
  return true;
}

export const resourceColumns = {
  board: "boardId",
  repo: "repoId",
  table: "tableId",
} as const;

export const initiativeUpdatesEffect = Effect.fn("initiative.updates")(
  function* (ids: string[]) {
    const database = yield* Database;
    const rows = yield* database.query((db) =>
      db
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
        ),
    );
    return rows;
  },
);

/** Promise boundary (same signature as before the migration). */
export const initiativeUpdates = (ids: string[]) =>
  Effect.runPromise(initiativeUpdatesEffect(ids));

/**
 * The latest updates of the given projects, each with the project it is on.
 * The projects must already be the requester's visible ones.
 */
export const projectUpdatesOnEffect = Effect.fn("initiative.projectUpdatesOn")(
  function* (projects: Array<{ id: string }>) {
    const ids = projects.map(({ id }) => id);
    if (!ids.length) return [];
    const database = yield* Database;
    // the newest two hundred: a page shows a stream, not an archive
    const rows = yield* database.query((db) =>
      db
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
        .innerJoin(
          projectTable,
          eq(projectUpdateTable.projectId, projectTable.id),
        )
        .leftJoin(userTable, eq(projectUpdateTable.authorId, userTable.id))
        .where(inArray(projectUpdateTable.projectId, ids))
        .orderBy(
          desc(projectUpdateTable.createdAt),
          desc(projectUpdateTable.id),
        )
        .limit(200),
    );
    return rows.map((row) => ({ ...row, kind: "project" as const }));
  },
);

/** Promise boundary (same signature as before the migration). */
export const projectUpdatesOn = (projects: Array<{ id: string }>) =>
  Effect.runPromise(projectUpdatesOnEffect(projects));

export const initiativeSummariesEffect = Effect.fn("initiative.summaries")(
  function* (
    organizationId: string,
    userId: string,
    includeArchived = false,
    id?: string,
  ) {
    const database = yield* Database;
    const candidates = yield* database.query((db) =>
      db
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
        .orderBy(asc(initiativeTable.name), asc(initiativeTable.id)),
    );
    const visible = new Set(
      yield* Effect.promise(() =>
        listAccessibleResourceIds({
          organizationId,
          userId,
          resourceType: "initiative",
          resourceIds: candidates.map(({ initiative }) => initiative.id),
        }),
      ),
    );
    if (!visible.size) return [];
    const ids = [...visible];
    const [memberships, updates] = yield* Effect.all(
      [
        database.query((db) =>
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
        ),
        database.query((db) =>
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
        ),
      ],
      { concurrency: "unbounded" },
    );
    const projectPrivileges = yield* Effect.promise(() =>
      getResourcePrivileges({
        organizationId,
        userId,
        resourceType: "project",
        resourceIds: memberships.map(({ id }) => id),
      }),
    );
    const projects = memberships.flatMap((row) => {
      const viewerPrivilege = projectPrivileges.get(row.id) ?? "none";
      return privilegeAllows(viewerPrivilege, "view")
        ? [{ ...row, viewerPrivilege }]
        : [];
    });
    const projectIds = projects.map(({ id }) => id);
    // what each project holds, from the loaders the Project page uses: one visible-board pass for all of them
    const progress = projectIds.length
      ? yield* Effect.promise(() =>
          getProjectsProgressMap(organizationId, projectIds, userId),
        )
      : new Map();
    const milestones = projectIds.length
      ? yield* Effect.promise(() =>
          listProjectMilestonesMap(organizationId, projectIds, userId),
        )
      : new Map();
    const health = projectIds.length
      ? yield* database.query((db) =>
          db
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
            ),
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
  },
);

/** Promise boundary (same signature as before the migration). */
export const initiativeSummaries = (
  organizationId: string,
  userId: string,
  includeArchived = false,
  id?: string,
) =>
  Effect.runPromise(
    initiativeSummariesEffect(organizationId, userId, includeArchived, id),
  );

/**
 * The initiative each of the given projects belongs to, keyed by project, when
 * the requester may see it. It is the project page's path, and the name the
 * digest gives a project's row. A project is in at most one initiative.
 */
export const projectInitiativesEffect = Effect.fn("initiative.byProject")(
  function* (organizationId: string, projectIds: string[], userId: string) {
    const byProject = new Map<
      string,
      { id: string; name: string; slug: string }
    >();
    if (!projectIds.length) return byProject;
    const database = yield* Database;
    const rows = yield* database.query((db) =>
      db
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
        ),
    );
    const visible = new Set(
      yield* Effect.promise(() =>
        listAccessibleResourceIds({
          organizationId,
          userId,
          resourceType: "initiative",
          resourceIds: [...new Set(rows.map((row) => row.id))],
        }),
      ),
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
  },
);

/** Promise boundary (same signature as before the migration). */
export const projectInitiatives = (
  organizationId: string,
  projectIds: string[],
  userId: string,
) =>
  Effect.runPromise(
    projectInitiativesEffect(organizationId, projectIds, userId),
  );

/** The initiative one project belongs to, when the requester may see it. */
export const projectInitiative = (
  organizationId: string,
  projectId: string,
  userId: string,
) =>
  projectInitiatives(organizationId, [projectId], userId).then(
    (map) => map.get(projectId) ?? null,
  );

export const initiativeResourcesEffect = Effect.fn("initiative.resources")(
  function* (organizationId: string, userId: string, initiativeId: string) {
    const database = yield* Database;
    const links = yield* database.query((db) =>
      db
        .select()
        .from(initiativeResourceTable)
        .where(eq(initiativeResourceTable.initiativeId, initiativeId))
        .orderBy(initiativeResourceTable.createdAt, initiativeResourceTable.id),
    );
    const perType = yield* Effect.all(
      resourceTypes.map((resourceType) =>
        Effect.gen(function* () {
          const column = resourceColumns[resourceType];
          const ids = links.flatMap((row) =>
            row[column] ? [row[column]] : [],
          );
          // The org-level Repos gate is async (typed twin); a plain call
          // here would return a Promise and never filter.
          const orgEnabled =
            resourceType === "repo"
              ? yield* areReposEnabledEffect(organizationId)
              : resourceType === "table"
                ? yield* areTablesEnabledEffect(organizationId)
                : true;
          if (!ids.length || !orgEnabled) return [];
          const visible = yield* Effect.promise(() =>
            listAccessibleResourceIds({
              organizationId,
              userId,
              resourceType,
              resourceIds: ids,
            }),
          );
          if (!visible.length) return [];
          const table = RESOURCE_TABLE[resourceType];
          const resources = yield* database.query((db) =>
            db
              .select({ id: table.id, name: table.name, slug: table.slug })
              .from(table)
              .where(
                and(
                  eq(table.organizationId, organizationId),
                  inArray(table.id, visible),
                ),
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
      ),
      { concurrency: "unbounded" },
    );
    return perType.flat();
  },
);

/** Promise boundary (same signature as before the migration). */
export const initiativeResources = (
  organizationId: string,
  userId: string,
  initiativeId: string,
) =>
  Effect.runPromise(
    initiativeResourcesEffect(organizationId, userId, initiativeId),
  );
