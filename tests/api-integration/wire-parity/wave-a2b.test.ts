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
import { effectFace } from "./harness";

/**
 * F2-final wave A2b wire contract (KFL-438, D1 evidence conversion): flag
 * (8 routes) and activity (5 routes). Every case states its expected answer
 * itself — explicit status, body and the x-kaneo-face / content-type
 * headers — with writes read back from the database and volatile ids and
 * timestamps checked by type. Face-level value conversions
 * (includeResolved === "true", ?? null raise targets) are pinned by the
 * happy paths.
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
      title: "A2b task",
      number,
      position: 0,
    })
    .returning();
  const task = inserted[0];
  if (!task) throw new Error("task insert failed");
  return task;
}

/**
 * Whole-body expectation helper: ids and timestamps are pinned by type
 * (expect.any(String)), every other field by value.
 */
const volatile = (fields: readonly string[]) =>
  Object.fromEntries(fields.map((field) => [field, expect.any(String)]));

/** A flag-type row as the API answers it, whole. */
const flagTypeRow = (expected: {
  id?: string;
  name: string;
  color: string | null;
  icon: string | null;
  position: number;
}) => ({
  id: expected.id ?? expect.any(String),
  boardId: expect.any(String),
  name: expected.name,
  color: expected.color,
  icon: expected.icon,
  position: expected.position,
  ...volatile(["createdAt", "updatedAt"]),
});

describe("API integration: F2-final wave A2b wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("flag types: board list (seeds defaults), create, update, delete", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // Board list seeds the four defaults on first read.
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    mockAuthenticatedSession(member.user);
    const effectList = await effectFace(
      `/api/flag/type/board/${fixture.board.id}`,
    );
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectList.headers.get("content-type")).toBe("application/json");
    // The whole array of seeded defaults is pinned.
    expect(JSON.parse(effectListText)).toEqual(
      [
        { name: "Blocked", color: "#ef4444", icon: "ban", position: 0 },
        { name: "Need Approval", color: "#f59e0b", icon: "stamp", position: 1 },
        { name: "Need Help", color: "#3b82f6", icon: "life-buoy", position: 2 },
        {
          name: "Need Input",
          color: "#8b5cf6",
          icon: "message-circle-question",
          position: 3,
        },
      ].map((type) => ({
        ...flagTypeRow(type),
        boardId: fixture.board.id,
      })),
    );

    // Create a custom type on the board.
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
    expect(created).toEqual({
      id: expect.any(String),
      boardId: fixture.board.id,
      name: "Escalation",
      color: "#ff0000",
      icon: null,
      position: 9,
      ...volatile(["createdAt", "updatedAt"]),
    });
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

    // PUT /type/:id mounts NO org middleware (orgAccess false).
    mockAuthenticatedSession(member.user);
    const effectPut = await effectFace(
      `/api/flag/type/${created.id}`,
      jsonInit("PUT", { name: "Escalated", icon: "bolt" }),
    );
    const effectPutText = await effectPut.text();
    expect(effectPut.status).toBe(200);
    expect(effectPut.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectPutText)).toEqual({
      id: created.id,
      boardId: fixture.board.id,
      name: "Escalated",
      color: "#ff0000",
      icon: "bolt",
      position: 9,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persistedPut = await db
      .select()
      .from(flagTypeTable)
      .where(eq(flagTypeTable.id, created.id))
      .limit(1);
    expect(persistedPut[0]).toMatchObject({ name: "Escalated", icon: "bolt" });

    mockAuthenticatedSession(member.user);
    const effectDel = await effectFace(`/api/flag/type/${created.id}`, {
      method: "DELETE",
    });
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDelText)).toEqual({
      id: created.id,
      boardId: fixture.board.id,
      name: "Escalated",
      color: "#ff0000",
      icon: "bolt",
      position: 9,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const gone = await db
      .select()
      .from(flagTypeTable)
      .where(eq(flagTypeTable.id, created.id))
      .limit(1);
    expect(gone.length).toBe(0);
  });

  it("task flags: raise, list (includeResolved=false), resolve with note", async () => {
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

    // Seed a flag type on each board.
    mockAuthenticatedSession(member.user);
    const typeResponse = await effectFace(
      "/api/flag/type",
      jsonInit("POST", { boardId: fixture.board.id, name: "Blocked" }),
    );
    expect(typeResponse.status).toBe(200);
    const type = (await typeResponse.json()) as { id: string };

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
    expect(flag).toEqual({
      id: expect.any(String),
      taskId: task.id,
      flagTypeId: type.id,
      flaggedBy: member.user.id,
      targetUserId: member.user.id,
      targetTeamId: null,
      note: "Blocking on vendor",
      resolveNote: null,
      resolvedBy: null,
      resolvedAt: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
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

    // List active flags (includeResolved omitted = false).
    mockAuthenticatedSession(member.user);
    const effectGet = await effectFace(
      `/api/flag/task/${task.id}?includeResolved=false`,
    );
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectGetText)).toEqual([
      {
        id: flag.id,
        taskId: task.id,
        flagTypeId: type.id,
        flagTypeName: "Blocked",
        flagTypeColor: null,
        flagTypeIcon: null,
        flaggedBy: member.user.id,
        flaggedByName: "Integration Test User",
        targetUserId: member.user.id,
        targetUserName: "Integration Test User",
        targetTeamId: null,
        targetTeamName: null,
        note: "Blocking on vendor",
        resolvedAt: null,
        resolvedBy: null,
        resolvedByName: null,
        ...volatile(["createdAt", "updatedAt"]),
      },
    ]);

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
    expect(resolved).toEqual({
      id: flag.id,
      taskId: task.id,
      flagTypeId: type.id,
      flaggedBy: member.user.id,
      targetUserId: member.user.id,
      targetTeamId: null,
      note: "Blocking on vendor",
      resolveNote: "Vendor unblocked",
      resolvedBy: member.user.id,
      resolvedAt: expect.any(String),
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persistedResolve = await db
      .select()
      .from(taskFlagTable)
      .where(eq(taskFlagTable.id, String(flag.id)))
      .limit(1);
    expect(persistedResolve[0]?.resolvedAt).not.toBeNull();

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
    expect(JSON.parse(effect400Text)).toEqual({
      data: { resolveNote: "   " },
      error: [
        {
          kind: "validation",
          type: "min_length",
          input: "",
          expected: ">=1",
          received: "0",
          message: "A note is required to unflag",
          requirement: 1,
          path: [
            {
              type: "object",
              origin: "value",
              input: { resolveNote: "   " },
              key: "resolveNote",
              value: "   ",
            },
          ],
        },
      ],
      success: false,
    });
  });

  it("activity: list, create (task:update), comment create/update/delete", async () => {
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
    const effectList0 = await effectFace(`/api/activity/${task.id}`);
    const effectList0Text = await effectList0.text();
    expect(effectList0.status).toBe(200);
    expect(effectList0.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectList0Text).toBe("[]");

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
    expect(created).toEqual({
      id: expect.any(String),
      taskId: task.id,
      type: "status_changed",
      userId: member.user.id,
      content: null,
      editHistory: [],
      eventData: { from: "todo", to: "doing" },
      externalUserName: null,
      externalUserAvatar: null,
      externalSource: null,
      externalUrl: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persistedActivity = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.id, String(created.id)))
      .limit(1);
    expect(persistedActivity[0]).toMatchObject({
      taskId: task.id,
      type: "status_changed",
      userId: member.user.id,
    });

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
    expect(comment).toEqual({
      id: expect.any(String),
      taskId: task.id,
      type: "comment",
      userId: member.user.id,
      content: "First!",
      editHistory: [],
      eventData: null,
      externalUserName: null,
      externalUserAvatar: null,
      externalSource: null,
      externalUrl: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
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

    mockAuthenticatedSession(member.user);
    const effectUpdate = await effectFace(
      "/api/activity/comment",
      jsonInit("PUT", { activityId: comment.id, comment: "Edited" }),
    );
    const effectUpdateText = await effectUpdate.text();
    expect(effectUpdate.status).toBe(200);
    expect(effectUpdate.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectUpdateText)).toEqual({
      id: comment.id,
      taskId: task.id,
      type: "comment",
      userId: member.user.id,
      content: "Edited",
      editHistory: [
        {
          userId: member.user.id,
          content: "First!",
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
    const persistedEdit = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.id, String(comment.id)))
      .limit(1);
    expect(persistedEdit[0]?.content).toBe("Edited");

    mockAuthenticatedSession(member.user);
    const effectDelete = await effectFace(
      "/api/activity/comment",
      jsonInit("DELETE", { activityId: comment.id }),
    );
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectDeleteText)).toEqual({
      id: comment.id,
      taskId: task.id,
      type: "comment",
      userId: member.user.id,
      content: "Edited",
      editHistory: [
        {
          userId: member.user.id,
          content: "First!",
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
    const gone = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.id, String(comment.id)))
      .limit(1);
    expect(gone.length).toBe(0);
  });

  it("flag: /mine lists a raised flag; includeResolved=true shows resolved; raise target 400s", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const task = await seedTask(
      fixture.board.id,
      fixture.columns.todo.id,
      member.user.id,
      5,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    mockAuthenticatedSession(member.user);
    const typeResponse = await effectFace(
      "/api/flag/type",
      jsonInit("POST", { boardId: fixture.board.id, name: "Blocked" }),
    );
    expect(typeResponse.status).toBe(200);
    const type = (await typeResponse.json()) as { id: string };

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

    mockAuthenticatedSession(member.user);
    const effectMine = await effectFace(
      `/api/flag/mine?organizationId=${member.organization.id}`,
    );
    const effectMineText = await effectMine.text();
    expect(effectMine.status).toBe(200);
    expect(effectMine.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectMineText)).toEqual([
      {
        id: flag.id,
        taskId: task.id,
        taskTitle: "A2b task",
        taskNumber: 5,
        boardId: fixture.board.id,
        boardName: "Board E",
        organizationId: member.organization.id,
        flagTypeId: type.id,
        flagTypeName: "Blocked",
        flagTypeColor: null,
        flagTypeIcon: null,
        flaggedBy: member.user.id,
        targetUserId: member.user.id,
        targetTeamId: null,
        note: "For you",
        createdAt: expect.any(String),
      },
    ]);

    // Resolve, then includeResolved=true must still show the flag.
    mockAuthenticatedSession(member.user);
    const effectResolve = await effectFace(
      `/api/flag/${flag.id}/resolve`,
      jsonInit("POST", { resolveNote: "Done" }),
    );
    expect(effectResolve.status).toBe(200);
    expect(effectResolve.headers.get("x-kaneo-face")).toBe("effect");
    const persistedResolved = await db
      .select()
      .from(taskFlagTable)
      .where(eq(taskFlagTable.id, flag.id))
      .limit(1);
    expect(persistedResolved[0]).toMatchObject({
      id: flag.id,
      resolveNote: "Done",
      resolvedBy: member.user.id,
    });
    expect(persistedResolved[0]?.resolvedAt).not.toBeNull();

    mockAuthenticatedSession(member.user);
    const effectResolved = await effectFace(
      `/api/flag/task/${task.id}?includeResolved=true`,
    );
    const effectResolvedText = await effectResolved.text();
    expect(effectResolved.status).toBe(200);
    expect(effectResolved.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectResolvedText)).toEqual([
      {
        id: flag.id,
        taskId: task.id,
        flagTypeId: type.id,
        flagTypeName: "Blocked",
        flagTypeColor: null,
        flagTypeIcon: null,
        flaggedBy: member.user.id,
        flaggedByName: "Integration Test User",
        targetUserId: member.user.id,
        targetUserName: "Integration Test User",
        targetTeamId: null,
        targetTeamName: null,
        note: "For you",
        resolvedAt: expect.any(String),
        resolvedBy: member.user.id,
        resolvedByName: "Integration Test User",
        ...volatile(["createdAt", "updatedAt"]),
      },
    ]);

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
  });
});
