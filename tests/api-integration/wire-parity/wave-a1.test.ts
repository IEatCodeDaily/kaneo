import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { milestoneTable } from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A1 wire contract (KFL-438, D1 evidence conversion):
 * workflow-rule, milestone, comment. Every case states its expected answer
 * itself — explicit status, body and the x-kaneo-face / content-type
 * headers — with writes read back from the database and volatile ids and
 * timestamps checked by type. While Hono still exists, each case also
 * proves the written values are what the legacy Hono face answers
 * (honoProof); that proof block goes with Hono in D1's removal commit.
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
 * D1 proof step (deleted with Hono): the legacy face must answer the same
 * status, headers and body (volatile values normalized away) as the
 * explicit expectations asserted on the Effect face. Returns the legacy
 * answer so a case can chain a follow-up proof call off it.
 */
async function honoProof(
  path: string,
  init: RequestInit | undefined,
  effect: Response,
  effectText: string,
  volatileFields: readonly string[] = [],
): Promise<{ status: number; text: string }> {
  const hono = await honoFace(path, init);
  const honoText = await hono.text();
  expect(hono.status).toBe(effect.status);
  expect(sortedHeaders(hono)).toBe(sortedHeaders(effect));
  expect(normalizeBody(volatileFields)(honoText)).toBe(
    normalizeBody(volatileFields)(effectText),
  );
  return { status: hono.status, text: honoText };
}

/** Volatile values (ids, timestamps) are pinned by type, not by value. */
const expectVolatileFields = (
  row: Record<string, unknown>,
  fields: readonly string[],
) => {
  for (const field of fields) {
    expect(typeof row[field], `${field} must serialize as a string`).toBe(
      "string",
    );
  }
};

describe("API integration: F2-final wave A1 wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("workflow-rule: GET list, PUT upsert, DELETE - both faces", async () => {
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
    await honoProof(
      `/api/workflow-rule/${board.id}`,
      undefined,
      effectGet,
      effectGetText,
    );

    // PUT upsert (independent boards per face)
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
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
    expect(rule).toMatchObject({
      boardId: fixture.board.id,
      integrationType: "slack",
      eventType: "task_moved",
      columnId: fixture.columns.todo.id,
    });
    expectVolatileFields(rule, ["id", "createdAt", "updatedAt"]);
    const persisted = await db.query.workflowRuleTable.findFirst({
      where: eq(schema.workflowRuleTable.id, rule.id),
    });
    expect(persisted).toMatchObject({
      boardId: fixture.board.id,
      integrationType: "slack",
      eventType: "task_moved",
    });
    // The Hono proof upserts its own fresh row (same create path, its own
    // board), and its id feeds the proof DELETE below.
    const proofPut = await honoProof(
      `/api/workflow-rule/${proofFixture.board.id}`,
      jsonInit("PUT", putBody(proofFixture)),
      effectPut,
      effectPutText,
      ["id", "boardId", "columnId", "createdAt", "updatedAt"],
    );
    const proofRule = JSON.parse(proofPut.text) as { id: string };

    // DELETE the created rule
    const effectDel = await effectFace(`/api/workflow-rule/${rule.id}`, {
      method: "DELETE",
    });
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toMatchObject({ id: rule.id });
    const gone = await db.query.workflowRuleTable.findFirst({
      where: eq(schema.workflowRuleTable.id, rule.id),
    });
    expect(gone).toBeUndefined();
    await honoProof(
      `/api/workflow-rule/${proofRule.id}`,
      { method: "DELETE" },
      effectDel,
      effectDelText,
      ["id", "boardId", "columnId", "createdAt", "updatedAt"],
    );
  });

  it("milestone: GET list, POST 410 inline face, GET unknown - both faces", async () => {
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
    await honoProof(
      `/api/milestone/board/${board.id}`,
      undefined,
      effectGet,
      effectGetText,
    );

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
    await honoProof(
      `/api/milestone/board/${board.id}`,
      jsonInit("POST", { name: "Nope" }),
      effectPost,
      effectPostText,
    );

    const effect404 = await effectFace(`/api/milestone/board/${board.id}/nope`);
    const effect404Text = await effect404.text();
    expect(effect404.status).toBe(404);
    expect(effect404.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect404Text).toBe("Milestone not found");
    await honoProof(
      `/api/milestone/board/${board.id}/nope`,
      undefined,
      effect404,
      effect404Text,
    );
  });

  it("milestone: assign to task matches on both faces (independent tasks)", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const proofTask = await seedTask(
      proofFixture.board.id,
      proofFixture.columns.todo.id,
      member.user.id,
      2,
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
    const row = JSON.parse(effectText) as Record<string, unknown>;
    expect(row).toMatchObject({
      id: task.id,
      boardId: fixture.board.id,
      milestoneId: null,
    });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
    const persisted = await db.query.taskTable.findFirst({
      where: eq(schema.taskTable.id, task.id),
    });
    expect(persisted?.milestoneId).toBeNull();
    await honoProof(
      `/api/milestone/board/${proofFixture.board.id}/task/${proofTask.id}`,
      jsonInit("PUT", { milestoneId: null }),
      effect,
      effectText,
      [
        "id",
        "boardId",
        "columnId",
        "createdAt",
        "updatedAt",
        "startDate",
        "dueDate",
        "number",
      ],
    );
  });

  it("comment: GET empty, POST, PUT, DELETE match on both faces (independent tasks)", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const proofTask = await seedTask(
      proofFixture.board.id,
      proofFixture.columns.todo.id,
      member.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    // GET empty list
    const effectGet = await effectFace(`/api/comment/${task.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGetText).toBe("[]");
    await honoProof(
      `/api/comment/${proofTask.id}`,
      undefined,
      effectGet,
      effectGetText,
    );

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
    expect(comment).toMatchObject({
      taskId: task.id,
      userId: member.user.id,
      content: "Wave A1 comment",
    });
    expectVolatileFields(comment, ["id", "createdAt", "updatedAt"]);
    // Comment rows live in the activity table (type "comment").
    const persisted = await db.query.activityTable.findFirst({
      where: eq(schema.activityTable.id, comment.id),
    });
    expect(persisted).toMatchObject({
      taskId: task.id,
      userId: member.user.id,
      content: "Wave A1 comment",
    });
    // The proof face's comment is created by the proof POST on its own
    // task (mirrors the Effect flow); its id feeds the PUT/DELETE proofs.
    const proofPost = await honoProof(
      `/api/comment/${proofTask.id}`,
      jsonInit("POST", { content: "Wave A1 comment" }),
      effectPost,
      effectPostText,
      ["id", "taskId", "createdAt", "updatedAt", "editedAt"],
    );
    const proofComment = JSON.parse(proofPost.text) as { id: string };

    // PUT update (own comment)
    const effectPut = await effectFace(
      `/api/comment/${comment.id}`,
      jsonInit("PUT", { content: "Edited" }),
    );
    const effectPutText = await effectPut.text();
    expect(effectPut.status).toBe(200);
    expect(effectPut.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectPutText)).toMatchObject({
      id: comment.id,
      content: "Edited",
    });
    const persistedEdit = await db.query.activityTable.findFirst({
      where: eq(schema.activityTable.id, comment.id),
    });
    expect(persistedEdit?.content).toBe("Edited");
    await honoProof(
      `/api/comment/${proofComment.id}`,
      jsonInit("PUT", { content: "Edited" }),
      effectPut,
      effectPutText,
      ["id", "taskId", "createdAt", "updatedAt", "editedAt"],
    );

    // DELETE (own comment)
    const effectDel = await effectFace(`/api/comment/${comment.id}`, {
      method: "DELETE",
    });
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toMatchObject({ id: comment.id });
    const gone = await db.query.activityTable.findFirst({
      where: eq(schema.activityTable.id, comment.id),
    });
    expect(gone).toBeUndefined();
    await honoProof(
      `/api/comment/${proofComment.id}`,
      { method: "DELETE" },
      effectDel,
      effectDelText,
      ["id", "taskId", "createdAt", "updatedAt", "editedAt"],
    );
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
    await honoProof(
      `/api/milestone/board/${board.id}`,
      init,
      effect,
      effectText,
    );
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

  it("milestone: update and delete match on both faces (independent milestones)", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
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
    const proofMilestone = await seedMilestone(proofFixture);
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
    const row = JSON.parse(effectText) as Record<string, unknown>;
    expect(row).toMatchObject({
      id: milestone.id,
      boardId: fixture.board.id,
      name: "Renamed",
      description: "after",
      status: "active",
      position: 3,
    });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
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
    await honoProof(
      `/api/milestone/board/${proofFixture.board.id}/${proofMilestone.id}`,
      updateInit,
      effect,
      effectText,
      ["id", "boardId", "createdAt", "updatedAt"],
    );

    // DELETE
    const effectDel = await effectFace(
      `/api/milestone/board/${fixture.board.id}/${milestone.id}`,
      { method: "DELETE" },
    );
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toMatchObject({ id: milestone.id });
    const gone = await db
      .select()
      .from(milestoneTable)
      .where(eq(milestoneTable.id, milestone.id))
      .limit(1);
    expect(gone.length).toBe(0);
    await honoProof(
      `/api/milestone/board/${proofFixture.board.id}/${proofMilestone.id}`,
      { method: "DELETE" },
      effectDel,
      effectDelText,
      ["id", "boardId", "createdAt", "updatedAt"],
    );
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
    // A ';' in the id would be delimiter-split by the effect router (serving
    // <task> where hono sees <task>;junk); the matcher's [^/;] guard keeps
    // it off the Effect face - no marker, the fetch path's own 404.
    const sneaky = await app.request(`/api/comment/${task.id};junk`);
    expect(sneaky.headers.get("x-kaneo-face")).toBeNull();
    expect(sneaky.status).toBe(404);
    expect(await sneaky.text()).toBe("404 Not Found");
    // Difference 3 (C1b): the Hono face keeps its organization-guard 400.
    // Removed with Hono.
    const sneakyHono = await honoFace(`/api/comment/${task.id};junk`);
    expect(sneakyHono.headers.get("x-kaneo-face")).toBeNull();
    expect(sneakyHono.status).toBe(400);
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
    // Difference 3 (C1b): the Hono face keeps its organization-guard 400.
    // Removed with Hono.
    const longHono = await honoFace(`/api/comment/${longId}`, {
      method: "DELETE",
    });
    expect(longHono.headers.get("x-kaneo-face")).toBeNull();
    expect(longHono.status).toBe(400);
  });

  it("comment: malformed JSON is the malformed-400 text on both sides", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const proofTask = await seedTask(
      proofFixture.board.id,
      proofFixture.columns.todo.id,
      member.user.id,
      2,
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
    await honoProof(`/api/comment/${proofTask.id}`, init, effect, effectText);
  });

  it("workflow-rule: invalid body is the same validation-400 on both sides", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const init = jsonInit("PUT", {
      integrationType: 42,
      eventType: "x",
      columnId: "y",
    });
    const effect = await effectFace(
      `/api/workflow-rule/${fixture.board.id}`,
      init,
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toMatchObject({ success: false });
    await honoProof(
      `/api/workflow-rule/${proofFixture.board.id}`,
      init,
      effect,
      effectText,
    );
  });

  it("comment: read-after-write GET pins list serialization on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const proofTask = await seedTask(
      proofFixture.board.id,
      proofFixture.columns.todo.id,
      member.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const init = jsonInit("POST", { content: "list serialization probe" });
    const post = await effectFace(`/api/comment/${task.id}`, init);
    expect(post.status).toBe(200);
    expect(post.headers.get("x-kaneo-face")).toBe("effect");
    const postProof = await effectFace(`/api/comment/${proofTask.id}`, init);
    expect(postProof.status).toBe(200);
    const effect = await effectFace(`/api/comment/${task.id}`);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const rows = JSON.parse(effectText) as {
      id: string;
      taskId: string;
      content: string;
    }[];
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({
      taskId: task.id,
      content: "list serialization probe",
    });
    expectVolatileFields(rows[0] ?? {}, ["id", "createdAt", "updatedAt"]);
    await honoProof(
      `/api/comment/${proofTask.id}`,
      undefined,
      effect,
      effectText,
      ["id", "taskId", "createdAt", "updatedAt"],
    );
  });
});
