import { and, asc, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import db from "../database";
import {
  initiativeTable,
  initiativeUpdateTable,
  projectTable,
  projectUpdateTable,
  userTable,
} from "../database/schema";
import { listAccessibleResourceIds } from "../resource-access";

async function loadWork(
  organizationId: string,
  userId: string,
  kind: "project" | "initiative",
  since: Date,
) {
  const table = kind === "project" ? projectTable : initiativeTable;
  const updates =
    kind === "project" ? projectUpdateTable : initiativeUpdateTable;
  const parentId =
    kind === "project"
      ? projectUpdateTable.projectId
      : initiativeUpdateTable.initiativeId;
  const candidates = await db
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
    .orderBy(asc(table.name), asc(table.id));
  const ids = await listAccessibleResourceIds({
    organizationId,
    userId,
    resourceType: kind,
    resourceIds: candidates.map(({ id }) => id),
  });
  if (!ids.length) return { work: [], activity: [], latest: [] };
  const visible = new Set(ids);
  const [latest, activity] = await Promise.all([
    db
      .selectDistinctOn([parentId], {
        parentId,
        health: updates.health,
        createdAt: updates.createdAt,
      })
      .from(updates)
      .where(inArray(parentId, ids))
      .orderBy(parentId, desc(updates.createdAt), desc(updates.id)),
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
  ]);
  return {
    work: candidates
      .filter(({ id }) => visible.has(id))
      .map((row) => ({ ...row, kind })),
    activity,
    latest,
  };
}

export async function workDigest(organizationId: string, userId: string) {
  const now = new Date();
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const today = now.toISOString().slice(0, 10);
  const results = await Promise.all([
    loadWork(organizationId, userId, "initiative", since),
    loadWork(organizationId, userId, "project", since),
  ]);
  const attention = results.flatMap(({ work, latest }) => {
    const byId = new Map(latest.map((row) => [row.parentId, row]));
    return work.flatMap((row) => {
      if (row.status !== "active" && row.status !== "started") return [];
      const update = byId.get(row.id);
      const reasons: Array<
        "at-risk" | "off-track" | "overdue" | "no-update" | "stale"
      > = [];
      if (update?.health === "at-risk" || update?.health === "off-track")
        reasons.push(update.health);
      if (row.targetDate && row.targetDate < today) reasons.push("overdue");
      if (!update) reasons.push("no-update");
      else if (update.createdAt < since) reasons.push("stale");
      return reasons.length ? [{ ...row, reasons }] : [];
    });
  });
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
}
