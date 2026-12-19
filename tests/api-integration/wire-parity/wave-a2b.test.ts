import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A2b wire parity (KFL-438): flag (8 routes) and activity
 * (5 routes). Both faces through the real app chain. Face-level value
 * conversions (includeResolved === "true", ?? null raise targets) are
 * pinned by the happy paths.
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

describe("API integration: F2-final wave A2b wire parity", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("flag types: board list (seeds defaults), create, update, delete - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // Board list seeds the four defaults on first read - per-face boards.
    const fixtureA = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: memberB.organization.id,
      name: "Board B",
    });
    mockAuthenticatedSession(memberA.user);
    const honoList = await honoFace(
      `/api/flag/type/board/${fixtureA.board.id}`,
    );
    const honoListText = await honoList.text();
    mockAuthenticatedSession(memberB.user);
    const effectList = await effectFace(
      `/api/flag/type/board/${fixtureB.board.id}`,
    );
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(honoList.status);
    expect(honoList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    const listVolatile = ["id", "boardId", "createdAt", "updatedAt"];
    expect(normalizeBody(listVolatile)(effectListText)).toBe(
      normalizeBody(listVolatile)(honoListText),
    );

    // Create a custom type on each face's board.
    const body = { name: "Escalation", color: "#ff0000", position: 9 };
    mockAuthenticatedSession(memberA.user);
    const honoPost = await honoFace(
      "/api/flag/type",
      jsonInit("POST", { ...body, boardId: fixtureA.board.id }),
    );
    const honoPostText = await honoPost.text();
    mockAuthenticatedSession(memberB.user);
    const effectPost = await effectFace(
      "/api/flag/type",
      jsonInit("POST", { ...body, boardId: fixtureB.board.id }),
    );
    const effectPostText = await effectPost.text();
    expect(effectPost.status).toBe(honoPost.status);
    expect(honoPost.status).toBe(200);
    expect(effectPost.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(listVolatile)(effectPostText)).toBe(
      normalizeBody(listVolatile)(honoPostText),
    );
    expect(sortedHeaders(effectPost)).toBe(sortedHeaders(honoPost));
    const honoType = JSON.parse(honoPostText) as { id: string };
    const effectType = JSON.parse(effectPostText) as { id: string };

    // PUT /type/:id mounts NO org middleware on the hono face - same on the
    // Effect face (orgAccess false).
    mockAuthenticatedSession(memberA.user);
    const honoPut = await honoFace(
      `/api/flag/type/${honoType.id}`,
      jsonInit("PUT", { name: "Escalated", icon: "bolt" }),
    );
    const honoPutText = await honoPut.text();
    mockAuthenticatedSession(memberB.user);
    const effectPut = await effectFace(
      `/api/flag/type/${effectType.id}`,
      jsonInit("PUT", { name: "Escalated", icon: "bolt" }),
    );
    const effectPutText = await effectPut.text();
    expect(effectPut.status).toBe(honoPut.status);
    expect(honoPut.status).toBe(200);
    expect(effectPut.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(listVolatile)(effectPutText)).toBe(
      normalizeBody(listVolatile)(honoPutText),
    );

    mockAuthenticatedSession(memberA.user);
    const honoDel = await honoFace(`/api/flag/type/${honoType.id}`, {
      method: "DELETE",
    });
    const honoDelText = await honoDel.text();
    mockAuthenticatedSession(memberB.user);
    const effectDel = await effectFace(`/api/flag/type/${effectType.id}`, {
      method: "DELETE",
    });
    const effectDelText = await effectDel.text();
    expect(effectDel.status).toBe(honoDel.status);
    expect(honoDel.status).toBe(200);
    expect(effectDel.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(listVolatile)(effectDelText)).toBe(
      normalizeBody(listVolatile)(honoDelText),
    );
    expect(sortedHeaders(effectDel)).toBe(sortedHeaders(honoDel));
  });

  it("task flags: raise, list (includeResolved=false), resolve with note - both faces", async () => {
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

    // Seed a flag type on each board.
    mockAuthenticatedSession(memberA.user);
    const typeA = JSON.parse(
      await (
        await honoFace(
          "/api/flag/type",
          jsonInit("POST", { boardId: fixtureA.board.id, name: "Blocked" }),
        )
      ).text(),
    ) as { id: string };
    mockAuthenticatedSession(memberB.user);
    const typeB = JSON.parse(
      await (
        await effectFace(
          "/api/flag/type",
          jsonInit("POST", { boardId: fixtureB.board.id, name: "Blocked" }),
        )
      ).text(),
    ) as { id: string };

    // The raise rule requires exactly one target (user XOR team).
    const raiseBody = {
      flagTypeId: "",
      targetUserId: "",
      targetTeamId: null,
      note: "Blocking on vendor",
    };
    mockAuthenticatedSession(memberA.user);
    const honoRaise = await honoFace(
      `/api/flag/task/${taskA.id}`,
      jsonInit("POST", {
        ...raiseBody,
        flagTypeId: typeA.id,
        targetUserId: memberA.user.id,
      }),
    );
    const honoRaiseText = await honoRaise.text();
    mockAuthenticatedSession(memberB.user);
    const effectRaise = await effectFace(
      `/api/flag/task/${taskB.id}`,
      jsonInit("POST", {
        ...raiseBody,
        flagTypeId: typeB.id,
        targetUserId: memberB.user.id,
      }),
    );
    const effectRaiseText = await effectRaise.text();
    expect(effectRaise.status).toBe(honoRaise.status);
    expect(honoRaise.status).toBe(200);
    expect(effectRaise.headers.get("x-kaneo-face")).toBe("effect");
    const raiseVolatile = [
      "id",
      "taskId",
      "flagTypeId",
      "flaggedBy",
      "targetUserId",
      "resolvedBy",
      "createdAt",
      "updatedAt",
      "resolvedAt",
    ];
    expect(normalizeBody(raiseVolatile)(effectRaiseText)).toBe(
      normalizeBody(raiseVolatile)(honoRaiseText),
    );
    expect(sortedHeaders(effectRaise)).toBe(sortedHeaders(honoRaise));
    const honoFlag = JSON.parse(honoRaiseText) as { id: string };
    const effectFlag = JSON.parse(effectRaiseText) as { id: string };

    // List active flags (includeResolved omitted = false).
    mockAuthenticatedSession(memberA.user);
    // Explicit false: the same face an omitted parameter would take.
    const honoGet = await honoFace(
      `/api/flag/task/${taskA.id}?includeResolved=false`,
    );
    const honoGetText = await honoGet.text();
    mockAuthenticatedSession(memberB.user);
    const effectGet = await effectFace(
      `/api/flag/task/${taskB.id}?includeResolved=false`,
    );
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(honoGet.status);
    expect(honoGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(raiseVolatile)(effectGetText)).toBe(
      normalizeBody(raiseVolatile)(honoGetText),
    );
    expect(sortedHeaders(effectGet)).toBe(sortedHeaders(honoGet));

    // Resolve with a note (the #107 rule: a note is required).
    mockAuthenticatedSession(memberA.user);
    const honoResolve = await honoFace(
      `/api/flag/${honoFlag.id}/resolve`,
      jsonInit("POST", { resolveNote: "Vendor unblocked" }),
    );
    const honoResolveText = await honoResolve.text();
    mockAuthenticatedSession(memberB.user);
    const effectResolve = await effectFace(
      `/api/flag/${effectFlag.id}/resolve`,
      jsonInit("POST", { resolveNote: "Vendor unblocked" }),
    );
    const effectResolveText = await effectResolve.text();
    expect(effectResolve.status).toBe(honoResolve.status);
    expect(honoResolve.status).toBe(200);
    expect(effectResolve.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(raiseVolatile)(effectResolveText)).toBe(
      normalizeBody(raiseVolatile)(honoResolveText),
    );
    expect(sortedHeaders(effectResolve)).toBe(sortedHeaders(honoResolve));

    // Empty resolveNote -> the same validator-400 on both faces.
    mockAuthenticatedSession(memberA.user);
    const hono400 = await honoFace(
      `/api/flag/${honoFlag.id}/resolve`,
      jsonInit("POST", { resolveNote: "   " }),
    );
    const hono400Text = await hono400.text();
    mockAuthenticatedSession(memberB.user);
    const effect400 = await effectFace(
      `/api/flag/${effectFlag.id}/resolve`,
      jsonInit("POST", { resolveNote: "   " }),
    );
    const effect400Text = await effect400.text();
    expect(effect400.status).toBe(hono400.status);
    expect(hono400.status).toBe(400);
    expect(effect400.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effect400Text)).toBe(
      normalizeBody([])(hono400Text),
    );
    expect(sortedHeaders(effect400)).toBe(sortedHeaders(hono400));
  });

  it("activity: list, create (task:update), comment create/update/delete - both faces", async () => {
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
    const honoList0 = await honoFace(`/api/activity/${taskA.id}`);
    const honoList0Text = await honoList0.text();
    mockAuthenticatedSession(memberB.user);
    const effectList0 = await effectFace(`/api/activity/${taskB.id}`);
    const effectList0Text = await effectList0.text();
    expect(effectList0.status).toBe(honoList0.status);
    expect(honoList0.status).toBe(200);
    expect(effectList0.headers.get("x-kaneo-face")).toBe("effect");
    expect(
      normalizeBody(["id", "taskId", "userId", "createdAt"])(effectList0Text),
    ).toBe(
      normalizeBody(["id", "taskId", "userId", "createdAt"])(honoList0Text),
    );

    // POST /create carries task:update permission on the hono face.
    mockAuthenticatedSession(memberA.user);
    const honoCreate = await honoFace(
      "/api/activity/create",
      jsonInit("POST", {
        taskId: taskA.id,
        userId: memberA.user.id,
        message: null,
        type: "status_changed",
        eventData: { from: "todo", to: "doing" },
      }),
    );
    const honoCreateText = await honoCreate.text();
    mockAuthenticatedSession(memberB.user);
    const effectCreate = await effectFace(
      "/api/activity/create",
      jsonInit("POST", {
        taskId: taskB.id,
        userId: memberB.user.id,
        message: null,
        type: "status_changed",
        eventData: { from: "todo", to: "doing" },
      }),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(honoCreate.status);
    expect(honoCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    const createVolatile = [
      "id",
      "taskId",
      "userId",
      "createdAt",
      "updatedAt",
      "editedAt",
    ];
    expect(normalizeBody(createVolatile)(effectCreateText)).toBe(
      normalizeBody(createVolatile)(honoCreateText),
    );
    expect(sortedHeaders(effectCreate)).toBe(sortedHeaders(honoCreate));

    // Comment lifecycle: create, update, delete.
    mockAuthenticatedSession(memberA.user);
    const honoComment = await honoFace(
      "/api/activity/comment",
      jsonInit("POST", { taskId: taskA.id, comment: "First!" }),
    );
    const honoCommentText = await honoComment.text();
    mockAuthenticatedSession(memberB.user);
    const effectComment = await effectFace(
      "/api/activity/comment",
      jsonInit("POST", { taskId: taskB.id, comment: "First!" }),
    );
    const effectCommentText = await effectComment.text();
    expect(effectComment.status).toBe(honoComment.status);
    expect(honoComment.status).toBe(200);
    expect(effectComment.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(createVolatile)(effectCommentText)).toBe(
      normalizeBody(createVolatile)(honoCommentText),
    );
    expect(sortedHeaders(effectComment)).toBe(sortedHeaders(honoComment));
    const honoActivity = JSON.parse(honoCommentText) as { id: string };
    const effectActivity = JSON.parse(effectCommentText) as { id: string };

    mockAuthenticatedSession(memberA.user);
    const honoUpdate = await honoFace(
      "/api/activity/comment",
      jsonInit("PUT", { activityId: honoActivity.id, comment: "Edited" }),
    );
    const honoUpdateText = await honoUpdate.text();
    mockAuthenticatedSession(memberB.user);
    const effectUpdate = await effectFace(
      "/api/activity/comment",
      jsonInit("PUT", { activityId: effectActivity.id, comment: "Edited" }),
    );
    const effectUpdateText = await effectUpdate.text();
    expect(effectUpdate.status).toBe(honoUpdate.status);
    expect(honoUpdate.status).toBe(200);
    expect(effectUpdate.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(createVolatile)(effectUpdateText)).toBe(
      normalizeBody(createVolatile)(honoUpdateText),
    );
    expect(sortedHeaders(effectUpdate)).toBe(sortedHeaders(honoUpdate));

    mockAuthenticatedSession(memberA.user);
    const honoDelete = await honoFace(
      "/api/activity/comment",
      jsonInit("DELETE", { activityId: honoActivity.id }),
    );
    const honoDeleteText = await honoDelete.text();
    mockAuthenticatedSession(memberB.user);
    const effectDelete = await effectFace(
      "/api/activity/comment",
      jsonInit("DELETE", { activityId: effectActivity.id }),
    );
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(honoDelete.status);
    expect(honoDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(createVolatile)(effectDeleteText)).toBe(
      normalizeBody(createVolatile)(honoDeleteText),
    );
    expect(sortedHeaders(effectDelete)).toBe(sortedHeaders(honoDelete));
  });

  it("flag: /mine lists a raised flag; includeResolved=true shows resolved; raise target 400s - both faces", async () => {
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
      5,
    );
    const taskB = await seedTask(
      fixtureB.board.id,
      fixtureB.columns.todo.id,
      memberB.user.id,
      6,
    );
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    mockAuthenticatedSession(memberA.user);
    const typeA = JSON.parse(
      await (
        await honoFace(
          "/api/flag/type",
          jsonInit("POST", { boardId: fixtureA.board.id, name: "Blocked" }),
        )
      ).text(),
    ) as { id: string };
    mockAuthenticatedSession(memberB.user);
    const typeB = JSON.parse(
      await (
        await effectFace(
          "/api/flag/type",
          jsonInit("POST", { boardId: fixtureB.board.id, name: "Blocked" }),
        )
      ).text(),
    ) as { id: string };

    // Neither-target raise: both faces must 400 (exactly-one rule).
    mockAuthenticatedSession(memberA.user);
    const honoNoTarget = await honoFace(
      `/api/flag/task/${taskA.id}`,
      jsonInit("POST", { flagTypeId: typeA.id }),
    );
    const honoNoTargetText = await honoNoTarget.text();
    mockAuthenticatedSession(memberB.user);
    const effectNoTarget = await effectFace(
      `/api/flag/task/${taskB.id}`,
      jsonInit("POST", { flagTypeId: typeB.id }),
    );
    const effectNoTargetText = await effectNoTarget.text();
    expect(effectNoTarget.status).toBe(honoNoTarget.status);
    expect(honoNoTarget.status).toBe(400);
    expect(effectNoTarget.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectNoTargetText)).toBe(
      normalizeBody([])(honoNoTargetText),
    );

    // Both-target raise: both faces must 400 too.
    mockAuthenticatedSession(memberA.user);
    const honoBoth = await honoFace(
      `/api/flag/task/${taskA.id}`,
      jsonInit("POST", {
        flagTypeId: typeA.id,
        targetUserId: memberA.user.id,
        targetTeamId: "team-x",
      }),
    );
    const honoBothText = await honoBoth.text();
    mockAuthenticatedSession(memberB.user);
    const effectBoth = await effectFace(
      `/api/flag/task/${taskB.id}`,
      jsonInit("POST", {
        flagTypeId: typeB.id,
        targetUserId: memberB.user.id,
        targetTeamId: "team-x",
      }),
    );
    const effectBothText = await effectBoth.text();
    expect(effectBoth.status).toBe(honoBoth.status);
    expect(honoBoth.status).toBe(400);
    expect(effectBoth.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectBothText)).toBe(
      normalizeBody([])(honoBothText),
    );

    // Valid raise targeting the same face's admin, then /mine on each face.
    mockAuthenticatedSession(memberA.user);
    const honoRaise = await honoFace(
      `/api/flag/task/${taskA.id}`,
      jsonInit("POST", {
        flagTypeId: typeA.id,
        targetUserId: memberA.user.id,
        note: "For you",
      }),
    );
    expect(honoRaise.status).toBe(200);
    mockAuthenticatedSession(memberB.user);
    const effectRaise = await effectFace(
      `/api/flag/task/${taskB.id}`,
      jsonInit("POST", {
        flagTypeId: typeB.id,
        targetUserId: memberB.user.id,
        note: "For you",
      }),
    );
    expect(effectRaise.status).toBe(200);
    expect(effectRaise.headers.get("x-kaneo-face")).toBe("effect");
    // The /mine payload echoes the per-face task/board/org identity.
    const mineVolatile = [
      "id",
      "taskId",
      "flagTypeId",
      "flaggedBy",
      "targetUserId",
      "resolvedBy",
      "createdAt",
      "updatedAt",
      "resolvedAt",
      "boardId",
      "boardName",
      "organizationId",
      "taskNumber",
    ];

    mockAuthenticatedSession(memberA.user);
    const honoMine = await honoFace(
      `/api/flag/mine?organizationId=${memberA.organization.id}`,
    );
    const honoMineText = await honoMine.text();
    mockAuthenticatedSession(memberB.user);
    const effectMine = await effectFace(
      `/api/flag/mine?organizationId=${memberB.organization.id}`,
    );
    const effectMineText = await effectMine.text();
    expect(effectMine.status).toBe(honoMine.status);
    expect(honoMine.status).toBe(200);
    expect(effectMine.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(mineVolatile)(effectMineText)).toBe(
      normalizeBody(mineVolatile)(honoMineText),
    );
    expect(sortedHeaders(effectMine)).toBe(sortedHeaders(honoMine));

    // Resolve, then includeResolved=true must still show the flag.
    mockAuthenticatedSession(memberA.user);
    const honoFlag = (
      JSON.parse(
        await (
          await honoFace(`/api/flag/task/${taskA.id}?includeResolved=false`)
        ).text(),
      ) as { id: string }[]
    )[0];
    mockAuthenticatedSession(memberB.user);
    const effectFlag = (
      JSON.parse(
        await (await effectFace(`/api/flag/task/${taskB.id}`)).text(),
      ) as { id: string }[]
    )[0];
    mockAuthenticatedSession(memberA.user);
    const honoResolve = await honoFace(
      `/api/flag/${honoFlag.id}/resolve`,
      jsonInit("POST", { resolveNote: "Done" }),
    );
    expect(
      honoResolve.status,
      `resolve ${honoFlag?.id}: ${(await honoResolve.text()).slice(0, 240)}`,
    ).toBe(200);
    mockAuthenticatedSession(memberB.user);
    const effectResolve = await effectFace(
      `/api/flag/${effectFlag.id}/resolve`,
      jsonInit("POST", { resolveNote: "Done" }),
    );
    expect(effectResolve.status).toBe(200);
    expect(effectResolve.headers.get("x-kaneo-face")).toBe("effect");

    mockAuthenticatedSession(memberA.user);
    const honoResolved = await honoFace(
      `/api/flag/task/${taskA.id}?includeResolved=true`,
    );
    const honoResolvedText = await honoResolved.text();
    mockAuthenticatedSession(memberB.user);
    const effectResolved = await effectFace(
      `/api/flag/task/${taskB.id}?includeResolved=true`,
    );
    const effectResolvedText = await effectResolved.text();
    expect(effectResolved.status).toBe(honoResolved.status);
    expect(honoResolved.status).toBe(200);
    expect(effectResolved.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(mineVolatile)(effectResolvedText)).toBe(
      normalizeBody(mineVolatile)(honoResolvedText),
    );
    expect(sortedHeaders(effectResolved)).toBe(sortedHeaders(honoResolved));
    const resolvedShown = (JSON.parse(effectResolvedText) as unknown[]).length;
    expect(resolvedShown, "the resolved flag must appear").toBeGreaterThan(0);

    // Query-fallback parity: an UNRESOLVABLE task id plus a valid
    // organizationId query resolves through the fallback (organization-access
    // middleware.ts:455-461) and reaches the core's empty/not-found face -
    // without the fallback both faces would emit the org-resolution 400.
    mockAuthenticatedSession(memberA.user);
    const honoFallback = await honoFace(
      `/api/flag/task/no-such-task?organizationId=${memberA.organization.id}`,
    );
    const honoFallbackText = await honoFallback.text();
    mockAuthenticatedSession(memberB.user);
    const effectFallback = await effectFace(
      `/api/flag/task/no-such-task?organizationId=${memberB.organization.id}`,
    );
    const effectFallbackText = await effectFallback.text();
    expect(effectFallback.status).toBe(honoFallback.status);
    // The core's not-found face (the fallback let it reach the task query).
    expect(honoFallback.status).toBe(404);
    expect(effectFallback.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectFallbackText)).toBe(
      normalizeBody([])(honoFallbackText),
    );
    expect(sortedHeaders(effectFallback)).toBe(sortedHeaders(honoFallback));
  });
});
