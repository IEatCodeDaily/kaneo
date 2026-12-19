import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A3 wire parity (KFL-438): task-relation (4 routes) - the
 * wave that promoted the inline POST/DELETE org resolution into the shared
 * fromSourceTask/fromTaskRelation helpers. Faces compared through the real
 * app chain.
 */

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

async function seedTask(
  boardId: string,
  columnId: string,
  userId: string,
  number: number,
) {
  const inserted = await db
    .insert(schema.taskTable)
    .values({
      boardId,
      columnId,
      userId,
      title: "A3 task",
      number,
      position: 0,
    })
    .returning();
  const task = inserted[0];
  if (!task) throw new Error("task insert failed");
  return task;
}

describe("API integration: F2-final wave A3 wire parity (task-relation)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("relation lifecycle: create, list by task, list by board, delete - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: memberB.organization.id,
      name: "Board B",
    });
    const sourceA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      memberA.user.id,
      1,
    );
    const targetA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      memberA.user.id,
      2,
    );
    const sourceB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      memberB.user.id,
      3,
    );
    const targetB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      memberB.user.id,
      4,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    // The list payload nests the per-face task/board identity.
    const relationVolatile = [
      "id",
      "sourceTaskId",
      "targetTaskId",
      "createdAt",
      "updatedAt",
      "number",
      "title",
      "boardId",
      "boardName",
      "organizationId",
      "userId",
    ];

    // POST / (the promoted fromSourceTask resolution).
    mockAuthenticatedSession(memberA.user);
    const honoCreate = await honoFace(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: sourceA.id,
        targetTaskId: targetA.id,
        relationType: "subtask",
      }),
    );
    const honoCreateText = await honoCreate.text();
    mockAuthenticatedSession(memberB.user);
    const effectCreate = await effectFace(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: sourceB.id,
        targetTaskId: targetB.id,
        relationType: "subtask",
      }),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(honoCreate.status);
    expect(honoCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(relationVolatile)(effectCreateText)).toBe(
      normalizeBody(relationVolatile)(honoCreateText),
    );
    expect(sortedHeaders(effectCreate)).toBe(sortedHeaders(honoCreate));

    // GET /:taskId - task-scoped list.
    mockAuthenticatedSession(memberA.user);
    const honoTaskList = await honoFace(`/api/task-relation/${sourceA.id}`);
    const honoTaskListText = await honoTaskList.text();
    mockAuthenticatedSession(memberB.user);
    const effectTaskList = await effectFace(`/api/task-relation/${sourceB.id}`);
    const effectTaskListText = await effectTaskList.text();
    expect(effectTaskList.status).toBe(honoTaskList.status);
    expect(honoTaskList.status).toBe(200);
    expect(effectTaskList.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(relationVolatile)(effectTaskListText)).toBe(
      normalizeBody(relationVolatile)(honoTaskListText),
    );
    expect(sortedHeaders(effectTaskList)).toBe(sortedHeaders(honoTaskList));

    // GET /board/:boardId - board-scoped list.
    mockAuthenticatedSession(memberA.user);
    const honoBoardList = await honoFace(
      `/api/task-relation/board/${fixtureA.board.id}`,
    );
    const honoBoardListText = await honoBoardList.text();
    mockAuthenticatedSession(memberB.user);
    const effectBoardList = await effectFace(
      `/api/task-relation/board/${fixtureB.board.id}`,
    );
    const effectBoardListText = await effectBoardList.text();
    expect(effectBoardList.status).toBe(honoBoardList.status);
    expect(honoBoardList.status).toBe(200);
    expect(effectBoardList.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(relationVolatile)(effectBoardListText)).toBe(
      normalizeBody(relationVolatile)(honoBoardListText),
    );
    expect(sortedHeaders(effectBoardList)).toBe(sortedHeaders(honoBoardList));

    // DELETE /:id (the promoted fromTaskRelation two-hop resolution).
    const honoRelation = JSON.parse(honoCreateText) as { id: string };
    const effectRelation = JSON.parse(effectCreateText) as { id: string };
    mockAuthenticatedSession(memberA.user);
    const honoDelete = await honoFace(`/api/task-relation/${honoRelation.id}`, {
      method: "DELETE",
    });
    const honoDeleteText = await honoDelete.text();
    mockAuthenticatedSession(memberB.user);
    const effectDelete = await effectFace(
      `/api/task-relation/${effectRelation.id}`,
      { method: "DELETE" },
    );
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(honoDelete.status);
    expect(honoDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(relationVolatile)(effectDeleteText)).toBe(
      normalizeBody(relationVolatile)(honoDeleteText),
    );
    expect(sortedHeaders(effectDelete)).toBe(sortedHeaders(honoDelete));
  });

  it("error faces: nonexistent source task 404, nonexistent relation 404, cross-user isolation - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: memberB.organization.id,
      name: "Board B",
    });
    const taskA = await seedTask(
      fixtureA.board.id,
      fixtureA.columns.todo.id,
      memberA.user.id,
      1,
    );
    const taskB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      memberB.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(memberA.user);

    // POST with a nonexistent source task: the fromSourceTask helper throws
    // the inline's exact 404 face.
    const honoNoSource = await honoFace(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: "no-such-task",
        targetTaskId: taskA.id,
        relationType: "related",
      }),
    );
    const honoNoSourceText = await honoNoSource.text();
    mockAuthenticatedSession(memberB.user);
    const effectNoSource = await effectFace(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: "no-such-task",
        targetTaskId: taskB.id,
        relationType: "related",
      }),
    );
    const effectNoSourceText = await effectNoSource.text();
    expect(effectNoSource.status).toBe(honoNoSource.status);
    expect(honoNoSource.status).toBe(404);
    expect(effectNoSource.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectNoSourceText)).toBe(
      normalizeBody([])(honoNoSourceText),
    );
    expect(sortedHeaders(effectNoSource)).toBe(sortedHeaders(honoNoSource));

    // DELETE with a nonexistent relation id: the fromTaskRelation helper's
    // exact 404 face.
    mockAuthenticatedSession(memberA.user);
    const honoNoRel = await honoFace("/api/task-relation/no-such-relation", {
      method: "DELETE",
    });
    const honoNoRelText = await honoNoRel.text();
    mockAuthenticatedSession(memberB.user);
    const effectNoRel = await effectFace(
      "/api/task-relation/no-such-relation",
      {
        method: "DELETE",
      },
    );
    const effectNoRelText = await effectNoRel.text();
    expect(effectNoRel.status).toBe(honoNoRel.status);
    expect(honoNoRel.status).toBe(404);
    expect(effectNoRel.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectNoRelText)).toBe(
      normalizeBody([])(honoNoRelText),
    );
    expect(sortedHeaders(effectNoRel)).toBe(sortedHeaders(honoNoRel));

    // Foreign-task: memberB resolving through memberA's existing task - the
    // org resolution finds the task but the access check rejects. Both
    // faces must answer identically.
    mockAuthenticatedSession(memberB.user);
    const honoForeign = await honoFace(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: taskA.id,
        targetTaskId: taskB.id,
        relationType: "related",
      }),
    );
    const honoForeignText = await honoForeign.text();
    mockAuthenticatedSession(memberB.user);
    const effectForeign = await effectFace(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: taskA.id,
        targetTaskId: taskB.id,
        relationType: "related",
      }),
    );
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(honoForeign.status);
    expect([400, 403, 404]).toContain(honoForeign.status);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectForeignText)).toBe(
      normalizeBody([])(honoForeignText),
    );
    expect(sortedHeaders(effectForeign)).toBe(sortedHeaders(honoForeign));
  });
});
