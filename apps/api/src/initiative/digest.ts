import { and, asc, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { Effect } from "effect";
import {
  initiativeTable,
  initiativeUpdateTable,
  projectTable,
  projectUpdateTable,
  userTable,
} from "../database/schema";
import { Database } from "../database/service";
import { listProjectMilestonesMap } from "../project/project-projection";
import { listAccessibleResourceIds } from "../resource-access";
import { projectInitiativesEffect } from "./projection";

type WorkRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  targetDate: string | null;
  kind: "project" | "initiative";
};

const loadWorkEffect = Effect.fn("initiative.loadWork")(function* (
  organizationId: string,
  userId: string,
  kind: "project" | "initiative",
  since: Date,
) {
  const database = yield* Database;
  const table = kind === "project" ? projectTable : initiativeTable;
  const updates =
    kind === "project" ? projectUpdateTable : initiativeUpdateTable;
  const parentId =
    kind === "project"
      ? projectUpdateTable.projectId
      : initiativeUpdateTable.initiativeId;
  const candidates = yield* database.query((db) =>
    db
      .select({
        id: table.id,
        name: table.name,
        slug: table.slug,
        status: table.status,
        targetDate: table.targetDate,
      })
      .from(table)
      .where(
        and(eq(table.organizationId, organizationId), isNull(table.archivedAt)),
      )
      .orderBy(asc(table.name), asc(table.id)),
  );
  const ids = yield* Effect.promise(() =>
    listAccessibleResourceIds({
      organizationId,
      userId,
      resourceType: kind,
      resourceIds: candidates.map(({ id }) => id),
    }),
  );
  if (!ids.length) return { work: [] as WorkRow[], activity: [], latest: [] };
  const visible = new Set(ids);
  const [latest, activity] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .selectDistinctOn([parentId], {
            parentId,
            health: updates.health,
            createdAt: updates.createdAt,
          })
          .from(updates)
          .where(inArray(parentId, ids))
          .orderBy(parentId, desc(updates.createdAt), desc(updates.id)),
      ),
      database.query((db) =>
        db
          .select({
            parentId,
            updateId: updates.id,
            health: updates.health,
            createdAt: updates.createdAt,
            content: updates.content,
            authorName: userTable.name,
          })
          .from(updates)
          .leftJoin(userTable, eq(updates.authorId, userTable.id))
          .where(and(inArray(parentId, ids), gte(updates.createdAt, since)))
          .orderBy(desc(updates.createdAt), desc(updates.id)),
      ),
    ],
    { concurrency: "unbounded" },
  );
  return {
    work: candidates
      .filter(({ id }) => visible.has(id))
      .map((row) => ({ ...row, kind })),
    activity,
    latest,
  };
});

/**
 * Open milestones of the given started projects that are overdue or due within
 * the week, each with the number of tickets it still holds open. The projects
 * are already the requester's visible ones, and the lister counts only the
 * tickets the requester may see.
 */
const dueMilestonesEffect = Effect.fn("initiative.dueMilestones")(function* (
  organizationId: string,
  userId: string,
  projects: Array<{ id: string; name: string; slug: string }>,
  today: string,
  until: string,
) {
  const ids = projects.map(({ id }) => id);
  if (!ids.length) return [];
  const byId = new Map(projects.map((project) => [project.id, project]));
  const byProject = yield* Effect.promise(() =>
    listProjectMilestonesMap(organizationId, ids, userId),
  );
  return (
    [...byProject.values()]
      .flat()
      .flatMap((row) => {
        // a milestone without a target date has nothing to be early or late against; a far one is not news yet
        if (row.completedAt || !row.targetDate || row.targetDate > until)
          return [];
        const project = byId.get(row.projectId);
        const reasons: DigestReason[] =
          row.targetDate < today ? ["overdue"] : ["due"];
        return [
          {
            kind: "milestone" as const,
            id: row.id,
            projectId: row.projectId,
            projectName: project?.name ?? null,
            name: row.name,
            slug: project?.slug ?? null,
            status: "started" as const,
            targetDate: row.targetDate,
            reasons,
            openCount: row.progress.eligible - row.progress.completed,
          },
        ];
      })
      // soonest first; a stable sort keeps each project's own order for equal dates
      .sort((a, b) => a.targetDate.localeCompare(b.targetDate))
  );
});

type DigestReason =
  | "at-risk"
  | "off-track"
  | "overdue"
  | "no-update"
  | "stale"
  | "due";

export const workDigestEffect = Effect.fn("initiative.workDigest")(function* (
  organizationId: string,
  userId: string,
) {
  const now = new Date();
  const day = 24 * 60 * 60 * 1000;
  const since = new Date(now.getTime() - 7 * day);
  const today = now.toISOString().slice(0, 10);
  const until = new Date(now.getTime() + 7 * day).toISOString().slice(0, 10);
  const results = yield* Effect.all(
    [
      loadWorkEffect(organizationId, userId, "initiative", since),
      loadWorkEffect(organizationId, userId, "project", since),
    ],
    { concurrency: "unbounded" },
  );
  const withReasons = ({ work, latest }: (typeof results)[number]) => {
    const byId = new Map(latest.map((row) => [row.parentId, row]));
    return work.flatMap((row) => {
      if (row.status !== "active" && row.status !== "started") return [];
      const update = byId.get(row.id);
      const reasons: DigestReason[] = [];
      if (update?.health === "at-risk" || update?.health === "off-track")
        reasons.push(update.health);
      if (row.targetDate && row.targetDate < today) reasons.push("overdue");
      if (!update) reasons.push("no-update");
      else if (update.createdAt < since) reasons.push("stale");
      return reasons.length ? [{ ...row, reasons }] : [];
    });
  };
  const projects = results[1].work;
  // a project's row names the initiative it sits in, when the requester may see it
  const initiatives = yield* projectInitiativesEffect(
    organizationId,
    projects.map(({ id }) => id),
    userId,
  );
  const milestoneAttention = yield* dueMilestonesEffect(
    organizationId,
    userId,
    projects.filter((row) => row.status === "started"),
    today,
    until,
  );
  const attention = [
    ...withReasons(results[0]),
    ...withReasons(results[1]).map((row) => ({
      ...row,
      initiative: initiatives.get(row.id) ?? null,
    })),
    ...milestoneAttention,
  ];
  const updates = results
    .flatMap(({ work, activity }) => {
      const byId = new Map(work.map((row) => [row.id, row]));
      return activity.flatMap(({ parentId, ...update }) => {
        const row = byId.get(parentId);
        return row ? [{ ...row, ...update }] : [];
      });
    })
    .sort(
      (a, b) =>
        b.createdAt.getTime() - a.createdAt.getTime() ||
        a.updateId.localeCompare(b.updateId),
    );
  return { since, attention, updates };
});

/** Promise boundary (same signature as before the migration). */
export const workDigest = (organizationId: string, userId: string) =>
  Effect.runPromise(workDigestEffect(organizationId, userId));
