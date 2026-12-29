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
 * F2-final wave A1 wire parity (KFL-438): workflow-rule, milestone,
 * comment. Both faces through the real app chain; the Effect face must
 * serve every case (x-kaneo-face) with byte-identical bodies and headers.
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

describe("API integration: F2-final wave A1 wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("workflow-rule: GET list, PUT upsert, DELETE - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { user } = member;
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(user);

    // GET empty list
    const honoGet = await honoFace(`/api/workflow-rule/${board.id}`);
    const effectGet = await effectFace(`/api/workflow-rule/${board.id}`);
    expect(effectGet.status).toBe(honoGet.status);
    expect(honoGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effectGet.text()).toBe(await honoGet.text());
    expect(sortedHeaders(effectGet)).toBe(sortedHeaders(honoGet));

    // PUT upsert (independent boards per face)
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const putBody = {
      integrationType: "slack",
      eventType: "task_moved",
      columnId: fixtureA.columns.todo.id,
    };
    const honoPut = await honoFace(
      `/api/workflow-rule/${fixtureA.board.id}`,
      jsonInit("PUT", putBody),
    );
    const effectPut = await effectFace(
      `/api/workflow-rule/${fixtureB.board.id}`,
      jsonInit("PUT", {
        ...putBody,
        columnId: fixtureB.columns.todo.id,
      }),
    );
    expect(effectPut.status).toBe(honoPut.status);
    expect(honoPut.status).toBe(200);
    expect(effectPut.headers.get("x-kaneo-face")).toBe("effect");
    const volatile = ["id", "boardId", "columnId", "createdAt", "updatedAt"];
    const honoPutText = await honoPut.text();
    const effectPutText = await effectPut.text();
    expect(normalizeBody(volatile)(effectPutText)).toBe(
      normalizeBody(volatile)(honoPutText),
    );

    // DELETE the created rules (typed id from each face's response)
    const honoRule = JSON.parse(honoPutText) as { id: string };
    const effectRule = JSON.parse(effectPutText) as { id: string };
    const honoDel = await honoFace(`/api/workflow-rule/${honoRule.id}`, {
      method: "DELETE",
    });
    const effectDel = await effectFace(`/api/workflow-rule/${effectRule.id}`, {
      method: "DELETE",
    });
    expect(effectDel.status).toBe(honoDel.status);
    expect(honoDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    const delVolatile = ["id", "boardId", "columnId", "createdAt", "updatedAt"];
    expect(normalizeBody(delVolatile)(await effectDel.text())).toBe(
      normalizeBody(delVolatile)(await honoDel.text()),
    );
    expect(sortedHeaders(effectDel)).toBe(sortedHeaders(honoDel));
  });

  it("milestone: GET list, POST 410 inline face, GET unknown - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    const honoGet = await honoFace(`/api/milestone/board/${board.id}`);
    const effectGet = await effectFace(`/api/milestone/board/${board.id}`);
    expect(effectGet.status).toBe(honoGet.status);
    expect(honoGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effectGet.text()).toBe(await honoGet.text());
    expect(sortedHeaders(effectGet)).toBe(sortedHeaders(honoGet));

    const honoPost = await honoFace(
      `/api/milestone/board/${board.id}`,
      jsonInit("POST", { name: "Nope" }),
    );
    const effectPost = await effectFace(
      `/api/milestone/board/${board.id}`,
      jsonInit("POST", { name: "Nope" }),
    );
    expect(effectPost.status).toBe(honoPost.status);
    expect(honoPost.status).toBe(410);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effectPost.text()).toBe(await honoPost.text());
    expect(sortedHeaders(effectPost)).toBe(sortedHeaders(honoPost));

    const hono404 = await honoFace(`/api/milestone/board/${board.id}/nope`);
    const effect404 = await effectFace(`/api/milestone/board/${board.id}/nope`);
    expect(effect404.status).toBe(hono404.status);
    expect(effect404.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effect404.text()).toBe(await hono404.text());
  });

  it("milestone: assign to task matches on both faces (independent tasks)", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const taskA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      member.user.id,
      1,
    );
    const taskB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      member.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    const hono = await honoFace(
      `/api/milestone/board/${fixtureA.board.id}/task/${taskA.id}`,
      jsonInit("PUT", { milestoneId: null }),
    );
    const effect = await effectFace(
      `/api/milestone/board/${fixtureB.board.id}/task/${taskB.id}`,
      jsonInit("PUT", { milestoneId: null }),
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const volatile = [
      "id",
      "boardId",
      "columnId",
      "milestoneId",
      "createdAt",
      "updatedAt",
      "startDate",
      "dueDate",
      "orderId",
      "number",
    ];
    expect(normalizeBody(volatile)(await effect.text())).toBe(
      normalizeBody(volatile)(await hono.text()),
    );
  });

  it("comment: GET empty, POST, PUT, DELETE match on both faces (independent tasks)", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const taskA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      member.user.id,
      1,
    );
    const taskB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      member.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    // GET empty lists
    const honoGet = await honoFace(`/api/comment/${taskA.id}`);
    const effectGet = await effectFace(`/api/comment/${taskB.id}`);
    expect(effectGet.status).toBe(honoGet.status);
    expect(honoGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effectGet.text()).toBe(await honoGet.text());
    expect(sortedHeaders(effectGet)).toBe(sortedHeaders(honoGet));

    // POST create
    const honoPost = await honoFace(
      `/api/comment/${taskA.id}`,
      jsonInit("POST", { content: "Wave A1 comment" }),
    );
    const effectPost = await effectFace(
      `/api/comment/${taskB.id}`,
      jsonInit("POST", { content: "Wave A1 comment" }),
    );
    expect(effectPost.status).toBe(honoPost.status);
    expect(honoPost.status).toBe(200);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    const postVolatile = ["id", "taskId", "createdAt", "updatedAt", "editedAt"];
    const honoPostText = await honoPost.text();
    const effectPostText = await effectPost.text();
    expect(normalizeBody(postVolatile)(effectPostText)).toBe(
      normalizeBody(postVolatile)(honoPostText),
    );

    // PUT update (own comment)
    const honoComment = JSON.parse(honoPostText) as { id: string };
    const effectComment = JSON.parse(effectPostText) as {
      id: string;
    };
    const honoPut = await honoFace(
      `/api/comment/${honoComment.id}`,
      jsonInit("PUT", { content: "Edited" }),
    );
    const effectPut = await effectFace(
      `/api/comment/${effectComment.id}`,
      jsonInit("PUT", { content: "Edited" }),
    );
    expect(effectPut.status).toBe(honoPut.status);
    expect(honoPut.status).toBe(200);
    expect(effectPut.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(postVolatile)(await effectPut.text())).toBe(
      normalizeBody(postVolatile)(await honoPut.text()),
    );

    // DELETE (own comment)
    const honoDel = await honoFace(`/api/comment/${honoComment.id}`, {
      method: "DELETE",
    });
    const effectDel = await effectFace(`/api/comment/${effectComment.id}`, {
      method: "DELETE",
    });
    expect(effectDel.status).toBe(honoDel.status);
    expect(honoDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(postVolatile)(await effectDel.text())).toBe(
      normalizeBody(postVolatile)(await honoDel.text()),
    );
    expect(sortedHeaders(effectDel)).toBe(sortedHeaders(honoDel));
  });

  it("milestone: unauthenticated POST gets the 401 middleware face, not the 410 literal", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const { mockAnonymousSession } = await import("../helpers/auth");
    mockAnonymousSession();
    const hono = await honoFace(
      `/api/milestone/board/${board.id}`,
      jsonInit("POST", { name: "Nope" }),
    );
    const effect = await effectFace(
      `/api/milestone/board/${board.id}`,
      jsonInit("POST", { name: "Nope" }),
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(401);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effect.text()).toBe(await hono.text());
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
  });

  it("wave A1: unknown shapes still fall through to the Hono face", async () => {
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
  });

  it("milestone: update and delete match on both faces (independent milestones)", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const seedMilestone = async (
      fixture: Awaited<ReturnType<typeof createBoardFixture>>,
    ) => {
      const inserted = await db
        .insert(milestoneTable)
        .values({
          boardId: fixture.board.id,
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
    const milestoneA = await seedMilestone(fixtureA);
    const milestoneB = await seedMilestone(fixtureB);
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);

    const updateInit = jsonInit("PUT", {
      name: "Renamed",
      description: "after",
      dueDate: "2026-12-25",
      status: "active",
      position: 3,
    });
    const hono = await honoFace(
      `/api/milestone/board/${fixtureA.board.id}/${milestoneA.id}`,
      updateInit,
    );
    const effect = await effectFace(
      `/api/milestone/board/${fixtureB.board.id}/${milestoneB.id}`,
      updateInit,
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const volatile = ["id", "boardId", "createdAt", "updatedAt"];
    const honoText = await hono.text();
    const effectText = await effect.text();
    expect(normalizeBody(volatile)(effectText)).toBe(
      normalizeBody(volatile)(honoText),
    );
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
    const honoRow = JSON.parse(honoText) as {
      name: string;
      description: string;
      status: string;
      position: number;
    };
    expect(honoRow).toMatchObject({
      name: "Renamed",
      description: "after",
      status: "active",
      position: 3,
    });

    // DELETE both
    const honoDel = await honoFace(
      `/api/milestone/board/${fixtureA.board.id}/${milestoneA.id}`,
      { method: "DELETE" },
    );
    const effectDel = await effectFace(
      `/api/milestone/board/${fixtureB.board.id}/${milestoneB.id}`,
      { method: "DELETE" },
    );
    expect(effectDel.status).toBe(honoDel.status);
    expect(honoDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    const honoDelText = await honoDel.text();
    expect(normalizeBody(volatile)(await effectDel.text())).toBe(
      normalizeBody(volatile)(honoDelText),
    );
  });

  it("router parity: ';'-suffixed and over-long ids bypass the Effect dispatch", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const taskA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      member.user.id,
      1,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const app = (await import("../../../apps/api/src/index")).createApp().app;
    // A ';' in the id would be delimiter-split by the effect router (serving
    // <task> where hono sees <task>;junk); the matcher's [^/;] guard keeps
    // it on the Hono face - no marker, hono's own response.
    const sneaky = await app.request(`/api/comment/${taskA.id};junk`);
    const sneakyHono = await honoFace(`/api/comment/${taskA.id};junk`);
    expect(sneaky.headers.get("x-kaneo-face")).toBeNull();
    expect(sneakyHono.headers.get("x-kaneo-face")).toBeNull();
    // Difference 3 (C1b): `;` ids are routing misses on the fetch path (401
    // anonymous, 404 `404 Not Found` signed in); the Hono face keeps its
    // organization-guard 400. Neither writes anything.
    expect(sneakyHono.status).toBe(400);
    expect(sneaky.status).toBe(404);
    expect(await sneaky.text()).toBe("404 Not Found");
    // A 101-char id would trip the effect router's param limit pre-auth.
    const longId = "x".repeat(101);
    // DELETE (unsafe): if the matcher let it through, the dispatcher would
    // answer an unmarked 500; hono serving its own face proves the bypass.
    const long = await app.request(`/api/comment/${longId}`, {
      method: "DELETE",
    });
    const longHono = await honoFace(`/api/comment/${longId}`, {
      method: "DELETE",
    });
    expect(long.headers.get("x-kaneo-face")).toBeNull();
    expect(longHono.headers.get("x-kaneo-face")).toBeNull();
    // Difference 3 (C1b): the over-long id is a routing miss on the fetch
    // path; the Hono face keeps its organization-guard 400.
    expect(longHono.status).toBe(400);
    expect(long.status).toBe(404);
    expect(await long.text()).toBe("404 Not Found");
  });

  it("comment: malformed JSON is the same 400 face on both sides", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const taskA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      member.user.id,
      1,
    );
    const taskB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      member.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const hono = await honoFace(`/api/comment/${taskA.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    const effect = await effectFace(`/api/comment/${taskB.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effect.text()).toBe(await hono.text());
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
  });

  it("workflow-rule: invalid body is the same validation-400 on both sides", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const hono = await honoFace(
      `/api/workflow-rule/${fixtureA.board.id}`,
      jsonInit("PUT", { integrationType: 42, eventType: "x", columnId: "y" }),
    );
    const effect = await effectFace(
      `/api/workflow-rule/${fixtureB.board.id}`,
      jsonInit("PUT", { integrationType: 42, eventType: "x", columnId: "y" }),
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(await effect.text())).toBe(
      normalizeBody([])(await hono.text()),
    );
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
  });

  it("comment: read-after-write GET pins list serialization on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const taskA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      member.user.id,
      1,
    );
    const taskB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      member.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const init = jsonInit("POST", { content: "list serialization probe" });
    const postA = await honoFace(`/api/comment/${taskA.id}`, init);
    const postB = await effectFace(`/api/comment/${taskB.id}`, init);
    expect(postA.status).toBe(200);
    expect(postB.status).toBe(200);
    const hono = await honoFace(`/api/comment/${taskA.id}`);
    const effect = await effectFace(`/api/comment/${taskB.id}`);
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    const honoListText = await hono.text();
    const honoList = JSON.parse(honoListText) as unknown[];
    expect(honoList.length).toBeGreaterThan(0);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const volatile = ["id", "taskId", "createdAt", "updatedAt", "editedAt"];
    expect(normalizeBody(volatile)(await effect.text())).toBe(
      normalizeBody(volatile)(honoListText),
    );
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
  });
});
