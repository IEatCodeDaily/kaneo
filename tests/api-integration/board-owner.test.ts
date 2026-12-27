import { readFileSync } from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { drainEventHandlers } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { checkUnassignedTicketsEffect } from "../../apps/api/src/scheduler/unassigned-tickets";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "./helpers/fixtures";

type Board = typeof schema.boardTable.$inferSelect;
type Task = typeof schema.taskTable.$inferSelect;

const send = (method: string, path: string, body: unknown) =>
  createApp().app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function setup() {
  const admin = await createOrganizationMember({ role: "owner" });
  const organizationId = admin.organization.id;
  const person = await createOrganizationMember({ userName: "Pat" });
  await db.insert(schema.organizationMemberTable).values({
    organizationId,
    userId: person.user.id,
    role: "member",
    joinedAt: new Date(),
  });
  const [team] = await db
    .insert(schema.teamTable)
    .values({
      id: "team-1",
      name: "Platform",
      organizationId,
      createdAt: new Date(),
    })
    .returning();
  await db.insert(schema.teamMemberTable).values({
    id: "team-member-1",
    teamId: team.id,
    userId: person.user.id,
    createdAt: new Date(),
  });
  const { board } = await createBoardFixture({ organizationId });
  mockAuthenticatedSession(admin.user);
  const save = (updates: Record<string, unknown>) =>
    send("PUT", `/api/board/${board.id}`, {
      name: board.name,
      icon: "Folder",
      slug: board.slug,
      description: "",
      isPublic: false,
      ...updates,
    });
  const create = async () => {
    const response = await send("POST", `/api/task/${board.id}`, {
      title: "New ticket",
      description: "",
      priority: "medium",
      status: "to-do",
    });
    expect(response.status).toBe(200);
    return (await response.json()) as Task;
  };
  const alerts = async (taskId: string) => {
    await drainEventHandlers();
    await Effect.runPromise(checkUnassignedTicketsEffect());
    const rows = await db
      .select({ userId: schema.notificationTable.userId })
      .from(schema.notificationTable)
      .where(
        and(
          eq(schema.notificationTable.resourceId, taskId),
          eq(schema.notificationTable.type, "task_needs_assignee"),
        ),
      );
    return rows.map(({ userId }) => userId);
  };
  return { admin, person, team, board, organizationId, save, create, alerts };
}

beforeEach(resetTestDatabase);

describe("API integration: board owner and default assignee (KFL-447)", () => {
  it("gives a new board its creator as default assignee, owned by the organization", async () => {
    const { admin, organizationId } = await setup();
    const response = await send("POST", "/api/board", {
      organizationId,
      name: "Roadmap",
      icon: "Folder",
      slug: "roadmap",
    });
    expect((await response.json()) as Board).toMatchObject({
      ownerId: null,
      ownerTeamId: null,
      defaultAssigneeId: admin.user.id,
    });
  });

  it("saves one owner, and refuses two or one from outside", async () => {
    const { person, team, save } = await setup();
    const saved = await save({ ownerId: null, ownerTeamId: team.id });
    expect((await saved.json()) as Board).toMatchObject({
      ownerId: null,
      ownerTeamId: team.id,
    });
    const both = await save({ ownerId: person.user.id, ownerTeamId: team.id });
    expect(both.status).toBe(400);
    const outsider = await createOrganizationMember();
    for (const updates of [
      { ownerId: outsider.user.id, ownerTeamId: null },
      { defaultAssigneeId: outsider.user.id, defaultAssigneeTeamId: null },
      { ownerId: null, ownerTeamId: "team-elsewhere" },
    ])
      expect((await save(updates)).status).toBe(400);
  });

  it("clears only the kind of owner that was sent", async () => {
    const { person, team, save } = await setup();
    await save({ ownerTeamId: team.id });
    const untouched = await save({ ownerId: null });
    expect((await untouched.json()) as Board).toMatchObject({
      ownerId: null,
      ownerTeamId: team.id,
    });
    const replaced = await save({ ownerId: person.user.id });
    expect((await replaced.json()) as Board).toMatchObject({
      ownerId: person.user.id,
      ownerTeamId: null,
    });
  });

  it("does not let a default assignee be cleared", async () => {
    const { person, save } = await setup();
    await save({ defaultAssigneeId: person.user.id });
    const cleared = await save({
      defaultAssigneeId: null,
      defaultAssigneeTeamId: null,
    });
    expect(cleared.status).toBe(400);
  });

  it("gives a new ticket to the default, else to the board's owner", async () => {
    const { person, team, save, create } = await setup();
    await save({ ownerId: null, ownerTeamId: team.id });
    expect(await create()).toMatchObject({ userId: null, teamId: team.id });
    await save({ defaultAssigneeId: person.user.id });
    expect(await create()).toMatchObject({
      userId: person.user.id,
      teamId: null,
    });
    // Someone who left the organization gets no new tickets.
    await db
      .delete(schema.organizationMemberTable)
      .where(eq(schema.organizationMemberTable.userId, person.user.id));
    expect(await create()).toMatchObject({ userId: null, teamId: team.id });
  });

  it("uses the default for imported tickets too", async () => {
    const { person, board, save } = await setup();
    await save({ defaultAssigneeId: person.user.id });
    const response = await send("POST", `/api/task/import/${board.id}`, {
      tasks: [{ title: "Imported", status: "to-do" }],
    });
    expect(response.status).toBe(200);
    const [task] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.title, "Imported"));
    expect(task?.userId).toBe(person.user.id);
    // A file of 500 tickets must not send 500 messages.
    await drainEventHandlers();
    expect(await db.select().from(schema.notificationTable)).toEqual([]);
    // Somebody the file names was picked on purpose, and does hear.
    await send("POST", `/api/task/import/${board.id}`, {
      tasks: [{ title: "Named", status: "to-do", userId: person.user.id }],
    });
    await drainEventHandlers();
    expect(await db.select().from(schema.notificationTable)).toMatchObject([
      { userId: person.user.id },
    ]);
  });

  it("passes over a default team of another organization", async () => {
    const { board, create } = await setup();
    const elsewhere = await createOrganizationMember();
    await db.insert(schema.teamTable).values({
      id: "team-elsewhere",
      name: "Elsewhere",
      organizationId: elsewhere.organization.id,
      createdAt: new Date(),
    });
    // Older versions saved a team without checking whose it was.
    await db
      .update(schema.boardTable)
      .set({ defaultAssigneeTeamId: "team-elsewhere" })
      .where(eq(schema.boardTable.id, board.id));
    expect(await create()).toMatchObject({ userId: null, teamId: null });
  });

  it("alerts the organization's owners about a ticket nobody has", async () => {
    const { admin, create, alerts } = await setup();
    // An older board: no owner of its own and no default.
    const task = await create();
    expect(task).toMatchObject({ userId: null, teamId: null });
    expect(await alerts(task.id)).toEqual([admin.user.id]);
  });

  it("alerts the team that owns the board, whichever way the assignee is cleared", async () => {
    const { admin, person, team, save, create, alerts } = await setup();
    await save({ ownerTeamId: team.id, defaultAssigneeId: admin.user.id });

    const viaAssignee = await create();
    expect(await alerts(viaAssignee.id)).toEqual([]);
    await send("PUT", `/api/task/assignee/${viaAssignee.id}`, {
      userId: null,
      teamId: null,
    });
    expect(await alerts(viaAssignee.id)).toEqual([person.user.id]);

    const viaUpdate = await create();
    await send("PUT", `/api/task/${viaUpdate.id}`, {
      title: viaUpdate.title,
      description: "",
      status: "to-do",
      priority: "medium",
      boardId: viaUpdate.boardId,
      position: 1,
    });
    expect(await alerts(viaUpdate.id)).toEqual([person.user.id]);

    const viaBulk = await create();
    await send("PATCH", "/api/task/bulk", {
      taskIds: [viaBulk.id],
      operation: "updateAssignee",
      value: null,
    });
    expect(await alerts(viaBulk.id)).toEqual([person.user.id]);
  });

  it("alerts once, and again only after the ticket had someone", async () => {
    const { admin, create, alerts } = await setup();
    const task = await create();
    const assign = (userId: string | null) =>
      send("PUT", `/api/task/assignee/${task.id}`, { userId, teamId: null });
    expect(await alerts(task.id)).toHaveLength(1);
    expect(await alerts(task.id)).toHaveLength(1);
    await assign(admin.user.id);
    expect(await alerts(task.id)).toHaveLength(1);
    await assign(null);
    expect(await alerts(task.id)).toHaveLength(2);
  });

  it("sends one alert when a deleted team leaves several tickets", async () => {
    const { admin, team, save, create } = await setup();
    await save({ defaultAssigneeTeamId: team.id });
    await create();
    await create();
    await db.delete(schema.teamTable).where(eq(schema.teamTable.id, team.id));
    await Effect.runPromise(checkUnassignedTicketsEffect());
    const rows = await db
      .select()
      .from(schema.notificationTable)
      .where(eq(schema.notificationTable.type, "task_needs_assignee"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: admin.user.id,
      eventData: { count: 2 },
    });
  });

  it("does not alert again when only the due date changes", async () => {
    const { create, alerts } = await setup();
    const task = await create();
    expect(await alerts(task.id)).toHaveLength(1);
    const changed = await send("PUT", `/api/task/due-date/${task.id}`, {
      dueDate: "2030-01-01T00:00:00.000Z",
    });
    expect(changed.status).toBe(200);
    expect(await alerts(task.id)).toHaveLength(1);
  });

  it("does not alert about tickets from before the migration", async () => {
    const { create, alerts } = await setup();
    const task = await create();
    const steps = readFileSync(
      new URL("../../apps/api/drizzle/0097_board_owner.sql", import.meta.url),
      "utf8",
    ).split("--> statement-breakpoint");
    await db.execute(sql.raw(steps.at(-1) ?? ""));
    expect(await alerts(task.id)).toEqual([]);
  });

  it("alerts the owner of the board a ticket moves to", async () => {
    const { admin, person, organizationId, create, alerts } = await setup();
    const task = await create();
    expect(await alerts(task.id)).toEqual([admin.user.id]);
    const move = async (ownerId: string | null) => {
      const { board } = await createBoardFixture({ organizationId });
      await db
        .update(schema.boardTable)
        .set({ ownerId })
        .where(eq(schema.boardTable.id, board.id));
      const moved = await send("PUT", `/api/task/move/${task.id}`, {
        destinationBoardId: board.id,
      });
      expect(moved.status).toBe(200);
    };
    // The same owners have heard already.
    await move(null);
    expect(await alerts(task.id)).toEqual([admin.user.id]);
    await move(person.user.id);
    expect((await alerts(task.id)).sort()).toEqual(
      [admin.user.id, person.user.id].sort(),
    );
  });

  it("alerts the organization's owners when the board's owner cannot see it", async () => {
    const { admin, person, board, create, alerts } = await setup();
    const task = await create();
    await db
      .update(schema.boardTable)
      .set({ ownerId: person.user.id, orgPrivilege: "none" })
      .where(eq(schema.boardTable.id, board.id));
    expect(await alerts(task.id)).toEqual([admin.user.id]);
  });

  it("keeps one board's failure to itself, and tries that board again", async () => {
    const { admin, organizationId, create, alerts } = await setup();
    const failing = await create();
    const { board: other } = await createBoardFixture({ organizationId });
    const [fine] = await db
      .insert(schema.taskTable)
      .values({ boardId: other.id, title: "Fine", status: "to-do", number: 1 })
      .returning();
    await db.execute(
      sql.raw(
        `ALTER TABLE "notification" ADD CONSTRAINT "refuse_one" CHECK ("resource_id" <> '${failing.id}')`,
      ),
    );
    try {
      expect(await alerts(failing.id)).toEqual([]);
      expect(await alerts(fine.id)).toEqual([admin.user.id]);
    } finally {
      await db.execute(
        sql.raw('ALTER TABLE "notification" DROP CONSTRAINT "refuse_one"'),
      );
    }
    expect(await alerts(failing.id)).toEqual([admin.user.id]);
    expect(await alerts(fine.id)).toEqual([admin.user.id]);
  });

  it("does not alert about a closed ticket", async () => {
    const { admin, save, create, alerts } = await setup();
    await save({ defaultAssigneeId: admin.user.id });
    const task = await create();
    await db
      .update(schema.taskTable)
      .set({ status: "done" })
      .where(eq(schema.taskTable.id, task.id));
    await send("PUT", `/api/task/assignee/${task.id}`, {
      userId: null,
      teamId: null,
    });
    expect(await alerts(task.id)).toEqual([]);
  });
});
