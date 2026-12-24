import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import {
  flagTypeTable,
  taskFlagTable,
} from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A2b wire contract (KFL-438, D1 evidence conversion): flag
 * (8 routes) and activity (5 routes). Every case states its expected answer
 * itself — explicit status, body and the x-kaneo-face / content-type
 * headers — with writes read back from the database and volatile ids and
 * timestamps checked by type. Face-level value conversions
 * (includeResolved === "true", ?? null raise targets) are pinned by the
 * happy paths. While Hono still exists, each case also proves the written
 * values are what the legacy Hono face answers (honoProof); that proof
 * block goes with Hono in D1's removal commit.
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

const flagVolatile = [
  "id",
  "taskId",
  "flagTypeId",
  "flaggedBy",
  "targetUserId",
  "resolvedBy",
  "resolvedAt",
  "createdAt",
  "updatedAt",
  // The list payloads join the task/board identity.
  "boardId",
  "boardName",
  "organizationId",
  "taskNumber",
];

const flagTypeVolatile = ["id", "boardId", "createdAt", "updatedAt"];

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
      title: "A2b task",
      number,
      position: 0,
    })
    .returning();
  const task = inserted[0];
  if (!task) throw new Error("task insert failed");
  return task;
}

describe("API integration: F2-final wave A2b wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("flag types: board list (seeds defaults), create, update, delete - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // Board list seeds the four defaults on first read - per-face boards.
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: proofMember.organization.id,
      name: "Board H",
    });
    mockAuthenticatedSession(member.user);
    const effectList = await effectFace(
      `/api/flag/type/board/${fixture.board.id}`,
    );
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectList.headers.get("content-type")).toBe("application/json");
    const defaults = JSON.parse(effectListText) as {
      id: string;
      boardId: string;
      name: string;
      color: string;
      icon: string;
      position: number;
    }[];
    expect(defaults.length).toBe(4);
    expect(defaults.map((type) => type.name)).toEqual([
      "Blocked",
      "Need Approval",
      "Need Help",
      "Need Input",
    ]);
    expect(defaults[0]).toMatchObject({
      boardId: fixture.board.id,
      color: "#ef4444",
      icon: "ban",
      position: 0,
    });
    for (const type of defaults) {
      expect(type.boardId).toBe(fixture.board.id);
      expectVolatileFields(type, ["id", "createdAt", "updatedAt"]);
    }
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/type/board/${proofFixture.board.id}`,
      undefined,
      effectList,
      effectListText,
      flagTypeVolatile,
    );

    // Create a custom type on each face's board.
    const body = { name: "Escalation", color: "#ff0000", position: 9 };
    mockAuthenticatedSession(member.user);
    const effectPost = await effectFace(
      "/api/flag/type",
      jsonInit("POST", { ...body, boardId: fixture.board.id }),
    );
    const effectPostText = await effectPost.text();
    expect(effectPost.status).toBe(200);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    const created = JSON.parse(effectPostText) as {
      id: string;
      boardId: string;
      name: string;
      position: number;
    };
    expect(created).toMatchObject({
      boardId: fixture.board.id,
      name: "Escalation",
      color: "#ff0000",
      position: 9,
    });
    expectVolatileFields(created, ["id", "createdAt", "updatedAt"]);
    const persisted = await db
      .select()
      .from(flagTypeTable)
      .where(eq(flagTypeTable.id, created.id))
      .limit(1);
    expect(persisted[0]).toMatchObject({
      boardId: fixture.board.id,
      name: "Escalation",
      color: "#ff0000",
    });
    mockAuthenticatedSession(proofMember.user);
    const proofPost = await honoProof(
      "/api/flag/type",
      jsonInit("POST", { ...body, boardId: proofFixture.board.id }),
      effectPost,
      effectPostText,
      flagTypeVolatile,
    );
    const proofType = JSON.parse(proofPost.text) as { id: string };

    // PUT /type/:id mounts NO org middleware on the hono face - same on
    // the Effect face (orgAccess false).
    mockAuthenticatedSession(member.user);
    const effectPut = await effectFace(
      `/api/flag/type/${created.id}`,
      jsonInit("PUT", { name: "Escalated", icon: "bolt" }),
    );
    const effectPutText = await effectPut.text();
    expect(effectPut.status).toBe(200);
    expect(effectPut.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectPutText)).toMatchObject({
      id: created.id,
      name: "Escalated",
      icon: "bolt",
    });
    const persistedPut = await db
      .select()
      .from(flagTypeTable)
      .where(eq(flagTypeTable.id, created.id))
      .limit(1);
    expect(persistedPut[0]).toMatchObject({ name: "Escalated", icon: "bolt" });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/type/${proofType.id}`,
      jsonInit("PUT", { name: "Escalated", icon: "bolt" }),
      effectPut,
      effectPutText,
      flagTypeVolatile,
    );

    mockAuthenticatedSession(member.user);
    const effectDel = await effectFace(`/api/flag/type/${created.id}`, {
      method: "DELETE",
    });
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toMatchObject({ id: created.id });
    const gone = await db
      .select()
      .from(flagTypeTable)
      .where(eq(flagTypeTable.id, created.id))
      .limit(1);
    expect(gone.length).toBe(0);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/type/${proofType.id}`,
      { method: "DELETE" },
      effectDel,
      effectDelText,
      flagTypeVolatile,
    );
  });

  it("task flags: raise, list (includeResolved=false), resolve with note - both faces", async () => {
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

    // Seed a flag type on each board.
    mockAuthenticatedSession(member.user);
    const typeResponse = await effectFace(
      "/api/flag/type",
      jsonInit("POST", { boardId: fixture.board.id, name: "Blocked" }),
    );
    expect(typeResponse.status).toBe(200);
    const type = (await typeResponse.json()) as { id: string };
    mockAuthenticatedSession(proofMember.user);
    const proofTypeResponse = await effectFace(
      "/api/flag/type",
      jsonInit("POST", { boardId: proofFixture.board.id, name: "Blocked" }),
    );
    expect(proofTypeResponse.status).toBe(200);
    const proofType = (await proofTypeResponse.json()) as { id: string };

    // The raise rule requires exactly one target (user XOR team).
    const raiseBody = {
      flagTypeId: type.id,
      targetUserId: member.user.id,
      targetTeamId: null,
      note: "Blocking on vendor",
    };
    mockAuthenticatedSession(member.user);
    const effectRaise = await effectFace(
      `/api/flag/task/${task.id}`,
      jsonInit("POST", raiseBody),
    );
    const effectRaiseText = await effectRaise.text();
    expect(effectRaise.status).toBe(200);
    expect(effectRaise.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectRaise.headers.get("content-type")).toBe("application/json");
    const flag = JSON.parse(effectRaiseText) as Record<string, unknown>;
    expect(flag).toMatchObject({
      taskId: task.id,
      flagTypeId: type.id,
      flaggedBy: member.user.id,
      targetUserId: member.user.id,
      resolvedBy: null,
      resolvedAt: null,
    });
    expectVolatileFields(flag, ["id", "createdAt", "updatedAt"]);
    const persisted = await db
      .select()
      .from(taskFlagTable)
      .where(eq(taskFlagTable.id, String(flag.id)))
      .limit(1);
    expect(persisted[0]).toMatchObject({
      taskId: task.id,
      flagTypeId: type.id,
      targetUserId: member.user.id,
    });
    mockAuthenticatedSession(proofMember.user);
    const proofRaise = await honoProof(
      `/api/flag/task/${proofTask.id}`,
      jsonInit("POST", {
        flagTypeId: proofType.id,
        targetUserId: proofMember.user.id,
        targetTeamId: null,
        note: "Blocking on vendor",
      }),
      effectRaise,
      effectRaiseText,
      flagVolatile,
    );
    const proofFlag = JSON.parse(proofRaise.text) as { id: string };

    // List active flags (includeResolved omitted = false).
    mockAuthenticatedSession(member.user);
    const effectGet = await effectFace(
      `/api/flag/task/${task.id}?includeResolved=false`,
    );
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    const listed = JSON.parse(effectGetText) as Record<string, unknown>[];
    expect(listed.length).toBe(1);
    expect(listed[0]).toMatchObject({ id: flag.id, taskId: task.id });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/task/${proofTask.id}?includeResolved=false`,
      undefined,
      effectGet,
      effectGetText,
      flagVolatile,
    );

    // Resolve with a note (the #107 rule: a note is required).
    mockAuthenticatedSession(member.user);
    const effectResolve = await effectFace(
      `/api/flag/${flag.id}/resolve`,
      jsonInit("POST", { resolveNote: "Vendor unblocked" }),
    );
    const effectResolveText = await effectResolve.text();
    expect(effectResolve.status).toBe(200);
    expect(effectResolve.headers.get("x-kaneo-face")).toBe("effect");
    const resolved = JSON.parse(effectResolveText) as Record<string, unknown>;
    expect(resolved).toMatchObject({
      id: flag.id,
      resolvedBy: member.user.id,
    });
    expect(resolved.resolvedAt).toBeTruthy();
    const persistedResolve = await db
      .select()
      .from(taskFlagTable)
      .where(eq(taskFlagTable.id, String(flag.id)))
      .limit(1);
    expect(persistedResolve[0]?.resolvedAt).not.toBeNull();
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/${proofFlag.id}/resolve`,
      jsonInit("POST", { resolveNote: "Vendor unblocked" }),
      effectResolve,
      effectResolveText,
      flagVolatile,
    );

    // Empty resolveNote -> the validator-400.
    mockAuthenticatedSession(member.user);
    const effect400 = await effectFace(
      `/api/flag/${flag.id}/resolve`,
      jsonInit("POST", { resolveNote: "   " }),
    );
    const effect400Text = await effect400.text();
    expect(effect400.status).toBe(400);
    expect(effect400.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect400.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effect400Text)).toMatchObject({ success: false });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/${proofFlag.id}/resolve`,
      jsonInit("POST", { resolveNote: "   " }),
      effect400,
      effect400Text,
    );
  });

  it("activity: list, create (task:update), comment create/update/delete - both faces", async () => {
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
    const activityVolatile = [
      "id",
      "taskId",
      "userId",
      "createdAt",
      "updatedAt",
      "editedAt",
    ];

    mockAuthenticatedSession(member.user);
    const effectList0 = await effectFace(`/api/activity/${task.id}`);
    const effectList0Text = await effectList0.text();
    expect(effectList0.status).toBe(200);
    expect(effectList0.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectList0Text).toBe("[]");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/activity/${proofTask.id}`,
      undefined,
      effectList0,
      effectList0Text,
    );

    // POST /create carries task:update permission.
    mockAuthenticatedSession(member.user);
    const effectCreate = await effectFace(
      "/api/activity/create",
      jsonInit("POST", {
        taskId: task.id,
        userId: member.user.id,
        message: null,
        type: "status_changed",
        eventData: { from: "todo", to: "doing" },
      }),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    const created = JSON.parse(effectCreateText) as Record<string, unknown>;
    expect(created).toMatchObject({
      taskId: task.id,
      userId: member.user.id,
      type: "status_changed",
    });
    expectVolatileFields(created, ["id", "createdAt", "updatedAt"]);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/activity/create",
      jsonInit("POST", {
        taskId: proofTask.id,
        userId: proofMember.user.id,
        message: null,
        type: "status_changed",
        eventData: { from: "todo", to: "doing" },
      }),
      effectCreate,
      effectCreateText,
      activityVolatile,
    );

    // Comment lifecycle: create, update, delete.
    mockAuthenticatedSession(member.user);
    const effectComment = await effectFace(
      "/api/activity/comment",
      jsonInit("POST", { taskId: task.id, comment: "First!" }),
    );
    const effectCommentText = await effectComment.text();
    expect(effectComment.status).toBe(200);
    expect(effectComment.headers.get("x-kaneo-face")).toBe("effect");
    const comment = JSON.parse(effectCommentText) as Record<string, unknown>;
    expect(comment).toMatchObject({
      taskId: task.id,
      userId: member.user.id,
      type: "comment",
      content: "First!",
    });
    expectVolatileFields(comment, ["id", "createdAt", "updatedAt"]);
    const persisted = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.id, String(comment.id)))
      .limit(1);
    expect(persisted[0]).toMatchObject({
      taskId: task.id,
      type: "comment",
      content: "First!",
    });
    mockAuthenticatedSession(proofMember.user);
    const proofComment = await honoProof(
      "/api/activity/comment",
      jsonInit("POST", { taskId: proofTask.id, comment: "First!" }),
      effectComment,
      effectCommentText,
      activityVolatile,
    );
    const proofActivity = JSON.parse(proofComment.text) as { id: string };

    mockAuthenticatedSession(member.user);
    const effectUpdate = await effectFace(
      "/api/activity/comment",
      jsonInit("PUT", { activityId: comment.id, comment: "Edited" }),
    );
    const effectUpdateText = await effectUpdate.text();
    expect(effectUpdate.status).toBe(200);
    expect(effectUpdate.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectUpdateText)).toMatchObject({
      id: comment.id,
      content: "Edited",
    });
    const persistedEdit = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.id, String(comment.id)))
      .limit(1);
    expect(persistedEdit[0]?.content).toBe("Edited");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/activity/comment",
      jsonInit("PUT", { activityId: proofActivity.id, comment: "Edited" }),
      effectUpdate,
      effectUpdateText,
      activityVolatile,
    );

    mockAuthenticatedSession(member.user);
    const effectDelete = await effectFace(
      "/api/activity/comment",
      jsonInit("DELETE", { activityId: comment.id }),
    );
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDeleteText)).toMatchObject({ id: comment.id });
    const gone = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.id, String(comment.id)))
      .limit(1);
    expect(gone.length).toBe(0);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/activity/comment",
      jsonInit("DELETE", { activityId: proofActivity.id }),
      effectDelete,
      effectDeleteText,
      activityVolatile,
    );
  });

  it("flag: /mine lists a raised flag; includeResolved=true shows resolved; raise target 400s - both faces", async () => {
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
      5,
    );
    const proofTask = await seedTask(
      proofFixture.board.id,
      proofFixture.columns.todo.id,
      proofMember.user.id,
      6,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    mockAuthenticatedSession(member.user);
    const typeResponse = await effectFace(
      "/api/flag/type",
      jsonInit("POST", { boardId: fixture.board.id, name: "Blocked" }),
    );
    expect(typeResponse.status).toBe(200);
    const type = (await typeResponse.json()) as { id: string };
    mockAuthenticatedSession(proofMember.user);
    const proofTypeResponse = await effectFace(
      "/api/flag/type",
      jsonInit("POST", { boardId: proofFixture.board.id, name: "Blocked" }),
    );
    expect(proofTypeResponse.status).toBe(200);
    const proofType = (await proofTypeResponse.json()) as { id: string };

    // Neither-target raise: must 400 (exactly-one rule).
    mockAuthenticatedSession(member.user);
    const effectNoTarget = await effectFace(
      `/api/flag/task/${task.id}`,
      jsonInit("POST", { flagTypeId: type.id }),
    );
    const effectNoTargetText = await effectNoTarget.text();
    expect(effectNoTarget.status).toBe(400);
    expect(effectNoTarget.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectNoTargetText).toBe(
      "A flag must target exactly one of targetUserId or targetTeamId",
    );
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/task/${proofTask.id}`,
      jsonInit("POST", { flagTypeId: proofType.id }),
      effectNoTarget,
      effectNoTargetText,
    );

    // Both-target raise: must 400 too.
    mockAuthenticatedSession(member.user);
    const effectBoth = await effectFace(
      `/api/flag/task/${task.id}`,
      jsonInit("POST", {
        flagTypeId: type.id,
        targetUserId: member.user.id,
        targetTeamId: "team-x",
      }),
    );
    const effectBothText = await effectBoth.text();
    expect(effectBoth.status).toBe(400);
    expect(effectBoth.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectBothText).toBe(
      "A flag must target exactly one of targetUserId or targetTeamId",
    );
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/task/${proofTask.id}`,
      jsonInit("POST", {
        flagTypeId: proofType.id,
        targetUserId: proofMember.user.id,
        targetTeamId: "team-x",
      }),
      effectBoth,
      effectBothText,
    );

    // Valid raise targeting the same face's admin, then /mine.
    mockAuthenticatedSession(member.user);
    const effectRaise = await effectFace(
      `/api/flag/task/${task.id}`,
      jsonInit("POST", {
        flagTypeId: type.id,
        targetUserId: member.user.id,
        note: "For you",
      }),
    );
    const effectRaiseText = await effectRaise.text();
    expect(effectRaise.status).toBe(200);
    expect(effectRaise.headers.get("x-kaneo-face")).toBe("effect");
    const flag = JSON.parse(effectRaiseText) as { id: string };
    const persisted = await db
      .select()
      .from(taskFlagTable)
      .where(eq(taskFlagTable.id, flag.id))
      .limit(1);
    expect(persisted[0]).toMatchObject({
      taskId: task.id,
      targetUserId: member.user.id,
    });
    mockAuthenticatedSession(proofMember.user);
    const proofRaise = await honoProof(
      `/api/flag/task/${proofTask.id}`,
      jsonInit("POST", {
        flagTypeId: proofType.id,
        targetUserId: proofMember.user.id,
        note: "For you",
      }),
      effectRaise,
      effectRaiseText,
      flagVolatile,
    );
    const proofFlag = JSON.parse(proofRaise.text) as { id: string };

    mockAuthenticatedSession(member.user);
    const effectMine = await effectFace(
      `/api/flag/mine?organizationId=${member.organization.id}`,
    );
    const effectMineText = await effectMine.text();
    expect(effectMine.status).toBe(200);
    expect(effectMine.headers.get("x-kaneo-face")).toBe("effect");
    const mine = JSON.parse(effectMineText) as Record<string, unknown>[];
    expect(mine.length).toBe(1);
    expect(mine[0]).toMatchObject({
      id: flag.id,
      taskId: task.id,
      boardId: fixture.board.id,
      boardName: "Board E",
      taskNumber: 5,
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/mine?organizationId=${proofMember.organization.id}`,
      undefined,
      effectMine,
      effectMineText,
      [...flagVolatile, "boardId", "boardName", "organizationId", "taskNumber"],
    );

    // Resolve, then includeResolved=true must still show the flag.
    mockAuthenticatedSession(member.user);
    const effectResolve = await effectFace(
      `/api/flag/${flag.id}/resolve`,
      jsonInit("POST", { resolveNote: "Done" }),
    );
    expect(effectResolve.status).toBe(200);
    expect(effectResolve.headers.get("x-kaneo-face")).toBe("effect");
    mockAuthenticatedSession(proofMember.user);
    await effectFace(`/api/flag/${proofFlag.id}/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ resolveNote: "Done" }),
    });

    mockAuthenticatedSession(member.user);
    const effectResolved = await effectFace(
      `/api/flag/task/${task.id}?includeResolved=true`,
    );
    const effectResolvedText = await effectResolved.text();
    expect(effectResolved.status).toBe(200);
    expect(effectResolved.headers.get("x-kaneo-face")).toBe("effect");
    const resolvedList = JSON.parse(effectResolvedText) as Record<
      string,
      unknown
    >[];
    expect(resolvedList.length).toBe(1);
    expect(resolvedList[0]).toMatchObject({ id: flag.id });
    expect(resolvedList[0]?.resolvedAt).toBeTruthy();
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/task/${proofTask.id}?includeResolved=true`,
      undefined,
      effectResolved,
      effectResolvedText,
      flagVolatile,
    );

    // Query-fallback parity: an UNRESOLVABLE task id plus a valid
    // organizationId query resolves through the fallback
    // (organization-access middleware) and reaches the core's not-found
    // face.
    mockAuthenticatedSession(member.user);
    const effectFallback = await effectFace(
      `/api/flag/task/no-such-task?organizationId=${member.organization.id}`,
    );
    const effectFallbackText = await effectFallback.text();
    expect(effectFallback.status).toBe(404);
    expect(effectFallback.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectFallbackText).toBe("Resource not found");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/flag/task/no-such-task?organizationId=${proofMember.organization.id}`,
      undefined,
      effectFallback,
      effectFallbackText,
    );
  });
});
