import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { milestoneTable } from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace } from "./harness";

/**
 * F2-final wave A1 wire contract (KFL-438, D1 evidence conversion):
 * workflow-rule, milestone, comment. Every case states its expected answer
 * itself — explicit status, body and the x-kaneo-face / content-type
 * headers — with writes read back from the database and volatile ids and
 * timestamps checked by type.
 */

const seedTask = async (
  boardId: string,
  columnId: string,
  userId: string,
  number: number,
) => {
  const insertedTasks = await db
    .insert(schema.taskTable)
    .values({
      boardId,
      columnId,
      userId,
      title: "Wave A1 task",
      number,
      position: 0,
    })
    .returning();
  const task = insertedTasks[0];
  if (!task) throw new Error("task insert failed");
  return task;
};

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * Whole-body expectation helper: ids and timestamps are pinned by type
 * (expect.any(String)), every other field by value.
 */
const volatile = (fields: readonly string[]) =>
  Object.fromEntries(fields.map((field) => [field, expect.any(String)]));

/** The seeded task row as the API answers it, whole (21 fields). */
const seededTaskRow = (
  task: { id: string; boardId: string; columnId: string; userId: string },
  title: string,
  number: number,
) => ({
  id: task.id,
  boardId: task.boardId,
  position: 0,
  number,
  userId: task.userId,
  teamId: null,
  title,
  description: null,
  descriptionHistory: [],
  status: "to-do",
  columnId: task.columnId,
  priority: "low",
  milestoneId: null,
  archivedAt: null,
  archivedBy: null,
  deletedAt: null,
  deletedBy: null,
  startDate: null,
  dueDate: null,
  ...volatile(["createdAt", "updatedAt"]),
});

describe("API integration: F2-final wave A1 wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("workflow-rule: GET list, PUT upsert, DELETE", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    // GET empty list
    const effectGet = await effectFace(`/api/workflow-rule/${board.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGet.headers.get("content-type")).toBe("application/json");
    expect(effectGetText).toBe("[]");

    // PUT upsert on a fresh board
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const putBody = (f: Awaited<ReturnType<typeof createBoardFixture>>) => ({
      integrationType: "slack",
      eventType: "task_moved",
      columnId: f.columns.todo.id,
    });
    const effectPut = await effectFace(
      `/api/workflow-rule/${fixture.board.id}`,
      jsonInit("PUT", putBody(fixture)),
    );
    const effectPutText = await effectPut.text();
    expect(effectPut.status).toBe(200);
    expect(effectPut.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectPut.headers.get("content-type")).toBe("application/json");
    const rule = JSON.parse(effectPutText) as {
      id: string;
      boardId: string;
      integrationType: string;
      eventType: string;
      columnId: string;
      createdAt: string;
      updatedAt: string;
    };
    expect(rule).toEqual({
      id: expect.any(String),
      boardId: fixture.board.id,
      integrationType: "slack",
      eventType: "task_moved",
      columnId: fixture.columns.todo.id,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persisted = await db.query.workflowRuleTable.findFirst({
      where: eq(schema.workflowRuleTable.id, rule.id),
    });
    expect(persisted).toMatchObject({
      boardId: fixture.board.id,
      integrationType: "slack",
      eventType: "task_moved",
    });

    // DELETE the created rule
    const effectDel = await effectFace(`/api/workflow-rule/${rule.id}`, {
      method: "DELETE",
    });
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toEqual({
      id: rule.id,
      boardId: fixture.board.id,
      integrationType: "slack",
      eventType: "task_moved",
      columnId: fixture.columns.todo.id,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const gone = await db.query.workflowRuleTable.findFirst({
      where: eq(schema.workflowRuleTable.id, rule.id),
    });
    expect(gone).toBeUndefined();
  });

  it("milestone: GET list, POST 410 inline face, GET unknown", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    const effectGet = await effectFace(`/api/milestone/board/${board.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGet.headers.get("content-type")).toBe("application/json");
    expect(effectGetText).toBe("[]");

    const effectPost = await effectFace(
      `/api/milestone/board/${board.id}`,
      jsonInit("POST", { name: "Nope" }),
    );
    const effectPostText = await effectPost.text();
    expect(effectPost.status).toBe(410);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectPost.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectPostText)).toEqual({
      error: "Create milestones in a Project.",
    });

    const effect404 = await effectFace(`/api/milestone/board/${board.id}/nope`);
    const effect404Text = await effect404.text();
    expect(effect404.status).toBe(404);
    expect(effect404.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect404Text).toBe("Milestone not found");
  });

  it("milestone: assign to task returns the updated task row", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    const effect = await effectFace(
      `/api/milestone/board/${fixture.board.id}/task/${task.id}`,
      jsonInit("PUT", { milestoneId: null }),
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual(
      seededTaskRow(task, "Wave A1 task", 1),
    );
    const persisted = await db.query.taskTable.findFirst({
      where: eq(schema.taskTable.id, task.id),
    });
    expect(persisted?.milestoneId).toBeNull();
  });

  it("comment: GET empty, POST, PUT, DELETE", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    // GET empty list
    const effectGet = await effectFace(`/api/comment/${task.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGetText).toBe("[]");

    // POST create
    const effectPost = await effectFace(
      `/api/comment/${task.id}`,
      jsonInit("POST", { content: "Wave A1 comment" }),
    );
    const effectPostText = await effectPost.text();
    expect(effectPost.status).toBe(200);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectPost.headers.get("content-type")).toBe("application/json");
    const comment = JSON.parse(effectPostText) as {
      id: string;
      taskId: string;
      userId: string;
      content: string;
      createdAt: string;
      updatedAt: string;
    };
    expect(comment).toEqual({
      id: expect.any(String),
      taskId: task.id,
      type: "comment",
      userId: member.user.id,
      content: "Wave A1 comment",
      editHistory: [],
      eventData: null,
      externalUserName: null,
      externalUserAvatar: null,
      externalSource: null,
      externalUrl: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    // Comment rows live in the activity table (type "comment").
    const persisted = await db.query.activityTable.findFirst({
      where: eq(schema.activityTable.id, comment.id),
    });
    expect(persisted).toMatchObject({
      taskId: task.id,
      userId: member.user.id,
      content: "Wave A1 comment",
    });

    // PUT update (own comment)
    const effectPut = await effectFace(
      `/api/comment/${comment.id}`,
      jsonInit("PUT", { content: "Edited" }),
    );
    const effectPutText = await effectPut.text();
    expect(effectPut.status).toBe(200);
    expect(effectPut.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectPutText)).toEqual({
      id: comment.id,
      taskId: task.id,
      type: "comment",
      userId: member.user.id,
      content: "Edited",
      editHistory: [
        {
          userId: member.user.id,
          content: "Wave A1 comment",
          editedAt: expect.any(String),
        },
      ],
      eventData: null,
      externalUserName: null,
      externalUserAvatar: null,
      externalSource: null,
      externalUrl: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persistedEdit = await db.query.activityTable.findFirst({
      where: eq(schema.activityTable.id, comment.id),
    });
    expect(persistedEdit?.content).toBe("Edited");

    // DELETE (own comment)
    const effectDel = await effectFace(`/api/comment/${comment.id}`, {
      method: "DELETE",
    });
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toEqual({
      id: comment.id,
      taskId: task.id,
      type: "comment",
      userId: member.user.id,
      content: "Edited",
      editHistory: [
        {
          userId: member.user.id,
          content: "Wave A1 comment",
          editedAt: expect.any(String),
        },
      ],
      eventData: null,
      externalUserName: null,
      externalUserAvatar: null,
      externalSource: null,
      externalUrl: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const gone = await db.query.activityTable.findFirst({
      where: eq(schema.activityTable.id, comment.id),
    });
    expect(gone).toBeUndefined();
  });

  it("milestone: unauthenticated POST gets the 401 middleware face, not the 410 literal", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAnonymousSession } = await import("../helpers/auth");
    mockAnonymousSession();
    const init = jsonInit("POST", { name: "Nope" });
    const effect = await effectFace(`/api/milestone/board/${board.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(401);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Unauthorized");
  });

  it("wave A1: unknown shapes are the 404 miss face with no marker", async () => {
    const member = await createOrganizationMember();
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const { createApp } = await import("../../../apps/api/src/index");
    const response = await createApp().app.request("/api/workflow-rule/x/y", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("x-kaneo-face")).toBeNull();
    expect(await response.text()).toBe("404 Not Found");
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=UTF-8",
    );
  });

  it("milestone: update and delete", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const seedMilestone = async (
      f: Awaited<ReturnType<typeof createBoardFixture>>,
    ) => {
      const inserted = await db
        .insert(milestoneTable)
        .values({
          boardId: f.board.id,
          name: "Wave A1 Milestone",
          description: "before",
          status: "planned",
          position: 0,
        })
        .returning();
      const milestone = inserted[0];
      if (!milestone) throw new Error("milestone insert failed");
      return milestone;
    };
    const milestone = await seedMilestone(fixture);
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    const updateInit = jsonInit("PUT", {
      name: "Renamed",
      description: "after",
      dueDate: "2026-12-25",
      status: "active",
      position: 3,
    });
    const effect = await effectFace(
      `/api/milestone/board/${fixture.board.id}/${milestone.id}`,
      updateInit,
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual({
      id: milestone.id,
      boardId: fixture.board.id,
      name: "Renamed",
      description: "after",
      dueDate: "2026-12-25T00:00:00.000Z",
      status: "active",
      position: 3,
      completedAt: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persisted = await db
      .select()
      .from(milestoneTable)
      .where(eq(milestoneTable.id, milestone.id))
      .limit(1);
    expect(persisted[0]).toMatchObject({
      name: "Renamed",
      description: "after",
      status: "active",
      position: 3,
    });

    // DELETE
    const effectDel = await effectFace(
      `/api/milestone/board/${fixture.board.id}/${milestone.id}`,
      { method: "DELETE" },
    );
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toEqual({
      id: milestone.id,
      boardId: fixture.board.id,
      name: "Renamed",
      description: "after",
      dueDate: "2026-12-25T00:00:00.000Z",
      status: "active",
      position: 3,
      completedAt: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const gone = await db
      .select()
      .from(milestoneTable)
      .where(eq(milestoneTable.id, milestone.id))
      .limit(1);
    expect(gone.length).toBe(0);
  });

  it("router parity: ';'-suffixed and over-long ids are routing misses on the fetch path", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const app = (await import("../../../apps/api/src/index")).createApp().app;
    // A ';' in the id would be delimiter-split by the effect router; the
    // matcher's [^/;] guard keeps it off the Effect face - no marker, the
    // fetch path's own 404.
    const sneaky = await app.request(`/api/comment/${task.id};junk`);
    expect(sneaky.headers.get("x-kaneo-face")).toBeNull();
    expect(sneaky.status).toBe(404);
    expect(await sneaky.text()).toBe("404 Not Found");
    // A 101-char id would trip the effect router's param limit pre-auth.
    const longId = "x".repeat(101);
    // DELETE (unsafe): if the matcher let it through, the dispatcher would
    // answer an unmarked 500; a clean 404 miss proves the bypass.
    const long = await app.request(`/api/comment/${longId}`, {
      method: "DELETE",
    });
    expect(long.headers.get("x-kaneo-face")).toBeNull();
    expect(long.status).toBe(404);
    expect(await long.text()).toBe("404 Not Found");
  });

  it("comment: malformed JSON is the malformed-400 text", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    };
    const effect = await effectFace(`/api/comment/${task.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Malformed JSON in request body");
  });

  it("workflow-rule: invalid body is the validation-400 JSON", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const invalidBody = {
      integrationType: 42,
      eventType: "x",
      columnId: "y",
    };
    const init = jsonInit("PUT", invalidBody);
    const effect = await effectFace(
      `/api/workflow-rule/${fixture.board.id}`,
      init,
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual({
      data: invalidBody,
      error: [
        {
          kind: "schema",
          type: "string",
          input: 42,
          expected: "string",
          received: "42",
          message: "Invalid type: Expected string but received 42",
          path: [
            {
              type: "object",
              origin: "value",
              input: invalidBody,
              key: "integrationType",
              value: 42,
            },
          ],
        },
      ],
      success: false,
    });
  });

  it("comment: read-after-write GET pins list serialization", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const init = jsonInit("POST", { content: "list serialization probe" });
    const post = await effectFace(`/api/comment/${task.id}`, init);
    expect(post.status).toBe(200);
    expect(post.headers.get("x-kaneo-face")).toBe("effect");
    const effect = await effectFace(`/api/comment/${task.id}`);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual([
      {
        id: expect.any(String),
        taskId: task.id,
        userId: member.user.id,
        content: "list serialization probe",
        ...volatile(["createdAt", "updatedAt"]),
        user: {
          name: member.user.name,
          image: null,
        },
      },
    ]);
  });
});
