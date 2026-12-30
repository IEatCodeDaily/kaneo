import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace } from "./harness";

/**
 * F2-final wave A3 wire contract (KFL-438, D1 evidence conversion):
 * task-relation (4 routes). Every case states its expected answer itself —
 * explicit status, body and the x-kaneo-face / content-type headers — with
 * writes read back from the database and volatile ids and timestamps
 * checked by type.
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

/** The nested task summary the relation lists carry. */
const taskSummary = (
  task: { id: string; boardId: string; userId: string },
  number: number,
) => ({
  id: task.id,
  title: "A3 task",
  status: "to-do",
  priority: "low",
  number,
  boardId: task.boardId,
  userId: task.userId,
  assigneeName: "Integration Test User",
});

describe("API integration: F2-final wave A3 wire parity (task-relation)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("relation lifecycle: create, list by task, list by board, delete", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const source = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      1,
    );
    const target = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      2,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // POST / (the fromSourceTask resolution).
    mockAuthenticatedSession(member.user);
    const effectCreate = await effectFace(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: source.id,
        targetTaskId: target.id,
        relationType: "subtask",
      }),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectCreate.headers.get("content-type")).toBe("application/json");
    const relation = JSON.parse(effectCreateText) as Record<string, unknown>;
    expect(relation).toEqual({
      id: expect.any(String),
      sourceTaskId: source.id,
      targetTaskId: target.id,
      relationType: "subtask",
      createdAt: expect.any(String),
    });
    const persisted = await db
      .select()
      .from(schema.taskRelationTable)
      .where(eq(schema.taskRelationTable.id, String(relation.id)))
      .limit(1);
    expect(persisted[0]).toMatchObject({
      sourceTaskId: source.id,
      targetTaskId: target.id,
      relationType: "subtask",
    });

    // GET /:taskId - task-scoped list.
    mockAuthenticatedSession(member.user);
    const effectTaskList = await effectFace(`/api/task-relation/${source.id}`);
    const effectTaskListText = await effectTaskList.text();
    expect(effectTaskList.status).toBe(200);
    expect(effectTaskList.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectTaskListText)).toEqual([
      {
        id: relation.id,
        sourceTaskId: source.id,
        targetTaskId: target.id,
        relationType: "subtask",
        createdAt: expect.any(String),
        sourceTask: taskSummary(source, 1),
        targetTask: taskSummary(target, 2),
      },
    ]);

    // GET /board/:boardId - board-scoped list: {relations, foreignTasks}.
    mockAuthenticatedSession(member.user);
    const effectBoardList = await effectFace(
      `/api/task-relation/board/${fixture.board.id}`,
    );
    const effectBoardListText = await effectBoardList.text();
    expect(effectBoardList.status).toBe(200);
    expect(effectBoardList.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectBoardListText)).toEqual({
      relations: [
        {
          id: relation.id,
          sourceTaskId: source.id,
          targetTaskId: target.id,
          relationType: "subtask",
        },
      ],
      foreignTasks: [],
    });

    // DELETE /:id (the fromTaskRelation two-hop resolution).
    mockAuthenticatedSession(member.user);
    const effectDelete = await effectFace(`/api/task-relation/${relation.id}`, {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDeleteText)).toEqual({
      id: relation.id,
      sourceTaskId: source.id,
      targetTaskId: target.id,
      relationType: "subtask",
      createdAt: expect.any(String),
    });
    const gone = await db
      .select()
      .from(schema.taskRelationTable)
      .where(eq(schema.taskRelationTable.id, String(relation.id)))
      .limit(1);
    expect(gone.length).toBe(0);
  });

  it("error faces: nonexistent source task 404, nonexistent relation 404, cross-user isolation", async () => {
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

    // POST with a nonexistent source task: the fromSourceTask helper
    // throws the inline's exact 404 face.
    const noSourceInit = jsonInit("POST", {
      sourceTaskId: "no-such-task",
      targetTaskId: task.id,
      relationType: "related",
    });
    const effectNoSource = await effectFace("/api/task-relation", noSourceInit);
    const effectNoSourceText = await effectNoSource.text();
    expect(effectNoSource.status).toBe(404);
    expect(effectNoSource.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectNoSourceText).toBe("Source task not found");

    // DELETE with a nonexistent relation id: the fromTaskRelation helper's
    // exact 404 face.
    mockAuthenticatedSession(member.user);
    const effectNoRel = await effectFace(
      "/api/task-relation/no-such-relation",
      {
        method: "DELETE",
      },
    );
    const effectNoRelText = await effectNoRel.text();
    expect(effectNoRel.status).toBe(404);
    expect(effectNoRel.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectNoRelText).toBe("Task relation not found");

    // Foreign-task: a non-member resolving through member's existing
    // task - the org resolution finds the task but the access check
    // rejects.
    const foreign = await createOrganizationMember({ role: "admin" });
    const secondTask = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      3,
    );
    mockAuthenticatedSession(foreign.user);
    const foreignInit = jsonInit("POST", {
      sourceTaskId: task.id,
      targetTaskId: secondTask.id,
      relationType: "related",
    });
    const effectForeign = await effectFace("/api/task-relation", foreignInit);
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectForeignText).toBe(
      "You don't have access to this organization",
    );
  });
});
