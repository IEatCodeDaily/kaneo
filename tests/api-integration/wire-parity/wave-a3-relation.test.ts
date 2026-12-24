import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A3 wire contract (KFL-438, D1 evidence conversion):
 * task-relation (4 routes). Every case states its expected answer itself —
 * explicit status, body and the x-kaneo-face / content-type headers — with
 * writes read back from the database and volatile ids and timestamps
 * checked by type. While Hono still exists, each case also proves the
 * written values are what the legacy Hono face answers (honoProof); that
 * proof block goes with Hono in D1's removal commit.
 */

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

// The list payload nests the per-task/board identity.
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

describe("API integration: F2-final wave A3 wire parity (task-relation)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("relation lifecycle: create, list by task, list by board, delete - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: proofMember.organization.id,
      name: "Board H",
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
    const proofSource = await seedTask(
      proofFixture.board.id,
      proofFixture.columns.todo.id,
      proofMember.user.id,
      3,
    );
    const proofTarget = await seedTask(
      proofFixture.board.id,
      proofFixture.columns.todo.id,
      proofMember.user.id,
      4,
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
    expect(relation).toMatchObject({
      sourceTaskId: source.id,
      targetTaskId: target.id,
      relationType: "subtask",
    });
    expectVolatileFields(relation, ["id", "createdAt"]);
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
    mockAuthenticatedSession(proofMember.user);
    const proofCreate = await honoProof(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: proofSource.id,
        targetTaskId: proofTarget.id,
        relationType: "subtask",
      }),
      effectCreate,
      effectCreateText,
      relationVolatile,
    );
    const proofRelation = JSON.parse(proofCreate.text) as { id: string };

    // GET /:taskId - task-scoped list.
    mockAuthenticatedSession(member.user);
    const effectTaskList = await effectFace(`/api/task-relation/${source.id}`);
    const effectTaskListText = await effectTaskList.text();
    expect(effectTaskList.status).toBe(200);
    expect(effectTaskList.headers.get("x-kaneo-face")).toBe("effect");
    const taskList = JSON.parse(effectTaskListText) as Record<
      string,
      unknown
    >[];
    expect(taskList.length).toBe(1);
    expect(taskList[0]).toMatchObject({
      id: relation.id,
      sourceTaskId: source.id,
      targetTaskId: target.id,
      relationType: "subtask",
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task-relation/${proofSource.id}`,
      undefined,
      effectTaskList,
      effectTaskListText,
      relationVolatile,
    );

    // GET /board/:boardId - board-scoped list: {relations, foreignTasks}.
    mockAuthenticatedSession(member.user);
    const effectBoardList = await effectFace(
      `/api/task-relation/board/${fixture.board.id}`,
    );
    const effectBoardListText = await effectBoardList.text();
    expect(effectBoardList.status).toBe(200);
    expect(effectBoardList.headers.get("x-kaneo-face")).toBe("effect");
    const boardList = JSON.parse(effectBoardListText) as {
      relations: Record<string, unknown>[];
      foreignTasks: Record<string, unknown>[];
    };
    expect(boardList.relations.length).toBe(1);
    expect(boardList.relations[0]).toMatchObject({ id: relation.id });
    expect(boardList.foreignTasks).toEqual([]);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task-relation/board/${proofFixture.board.id}`,
      undefined,
      effectBoardList,
      effectBoardListText,
      relationVolatile,
    );

    // DELETE /:id (the fromTaskRelation two-hop resolution).
    mockAuthenticatedSession(member.user);
    const effectDelete = await effectFace(`/api/task-relation/${relation.id}`, {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDeleteText)).toMatchObject({ id: relation.id });
    const gone = await db
      .select()
      .from(schema.taskRelationTable)
      .where(eq(schema.taskRelationTable.id, String(relation.id)))
      .limit(1);
    expect(gone.length).toBe(0);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/task-relation/${proofRelation.id}`,
      { method: "DELETE" },
      effectDelete,
      effectDeleteText,
      relationVolatile,
    );
  });

  it("error faces: nonexistent source task 404, nonexistent relation 404, cross-user isolation - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: proofMember.organization.id,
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
      proofMember.user.id,
      2,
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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/task-relation",
      jsonInit("POST", {
        sourceTaskId: "no-such-task",
        targetTaskId: proofTask.id,
        relationType: "related",
      }),
      effectNoSource,
      effectNoSourceText,
    );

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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/task-relation/no-such-relation",
      { method: "DELETE" },
      effectNoRel,
      effectNoRelText,
    );

    // Foreign-task: proofMember resolving through member's existing task -
    // the org resolution finds the task but the access check rejects.
    mockAuthenticatedSession(proofMember.user);
    const foreignInit = jsonInit("POST", {
      sourceTaskId: task.id,
      targetTaskId: proofTask.id,
      relationType: "related",
    });
    const effectForeign = await effectFace("/api/task-relation", foreignInit);
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectForeignText).toBe(
      "You don't have access to this organization",
    );
    await honoProof(
      "/api/task-relation",
      foreignInit,
      effectForeign,
      effectForeignText,
    );
  });
});
