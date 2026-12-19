import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A3b wire parity (KFL-438): time-entry (4 routes) - the
 * Date-coercion faces (startTime/endTime string -> Date) replayed on both
 * faces.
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
  const dbModule = await import("../../../apps/api/src/database");
  const inserted = await dbModule.default
    .insert(dbModule.schema.taskTable)
    .values({
      boardId,
      columnId,
      userId,
      title: "A3b task",
      number,
      position: 0,
    })
    .returning();
  const task = inserted[0];
  if (!task) throw new Error("task insert failed");
  return task;
}

describe("API integration: F2-final wave A3b wire parity (time-entry)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("lifecycle: create with Date coercion, list by task, get one, update - both faces", async () => {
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
    const entryVolatile = [
      "id",
      "taskId",
      "userId",
      "createdAt",
      "updatedAt",
    ];
    // Dates differ per face (session timezone); mask before comparing.
    const norm = (t: string) =>
      normalizeBody(entryVolatile)(t.replace(/"2026-12-19[^"]*"/g, '"D"'));

    // POST / - the Date coercion faces.
    mockAuthenticatedSession(memberA.user);
    const honoCreate = await honoFace(
      "/api/time-entry",
      jsonInit("POST", {
        taskId: taskA.id,
        startTime: "2026-12-19T09:00:00.000Z",
        endTime: "2026-12-19T11:30:00.000Z",
        description: "A3b session",
      }),
    );
    const honoCreateText = await honoCreate.text();
    mockAuthenticatedSession(memberB.user);
    const effectCreate = await effectFace(
      "/api/time-entry",
      jsonInit("POST", {
        taskId: taskB.id,
        startTime: "2026-12-19T09:00:00.000Z",
        endTime: "2026-12-19T11:30:00.000Z",
        description: "A3b session",
      }),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(honoCreate.status);
    expect(honoCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    expect(norm(effectCreateText)).toBe(norm(honoCreateText));
    // The Date coercion is pinned exactly: the stored Date re-serializes to
    // the same UTC instant the client sent.
    expect(effectCreateText).toContain("2026-12-19T09:00:00.000Z");
    expect(effectCreateText).toContain("2026-12-19T11:30:00.000Z");
    expect(sortedHeaders(effectCreate)).toBe(sortedHeaders(honoCreate));

    // GET /task/:taskId - the task-scoped list.
    mockAuthenticatedSession(memberA.user);
    const honoList = await honoFace(`/api/time-entry/task/${taskA.id}`);
    const honoListText = await honoList.text();
    mockAuthenticatedSession(memberB.user);
    const effectList = await effectFace(`/api/time-entry/task/${taskB.id}`);
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(honoList.status);
    expect(honoList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    expect(norm(effectListText)).toBe(norm(honoListText));
    expect(sortedHeaders(effectList)).toBe(sortedHeaders(honoList));

    // GET /:id - the single-entry fetch.
    const honoEntry = JSON.parse(
      honoCreateText.replace(/"2026-12-19[^"]*"/g, '"D"'),
    ) as { id: string };
    const effectEntry = JSON.parse(
      effectCreateText.replace(/"2026-12-19[^"]*"/g, '"D"'),
    ) as { id: string };
    mockAuthenticatedSession(memberA.user);
    const honoGet = await honoFace(`/api/time-entry/${honoEntry.id}`);
    const honoGetText = await honoGet.text();
    mockAuthenticatedSession(memberB.user);
    const effectGet = await effectFace(`/api/time-entry/${effectEntry.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(honoGet.status);
    expect(honoGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(norm(effectGetText)).toBe(norm(honoGetText));
    expect(sortedHeaders(effectGet)).toBe(sortedHeaders(honoGet));

    // PUT /:id - the update with a new Date coercion (endTime dropped).
    mockAuthenticatedSession(memberA.user);
    const honoUpdate = await honoFace(`/api/time-entry/${honoEntry.id}`, {
      ...jsonInit("PUT", {
        startTime: "2026-12-19T13:00:00.000Z",
        description: "A3b updated",
      }),
    });
    const honoUpdateText = await honoUpdate.text();
    mockAuthenticatedSession(memberB.user);
    const effectUpdate = await effectFace(`/api/time-entry/${effectEntry.id}`, {
      ...jsonInit("PUT", {
        startTime: "2026-12-19T13:00:00.000Z",
        description: "A3b updated",
      }),
    });
    const effectUpdateText = await effectUpdate.text();
    expect(effectUpdate.status).toBe(honoUpdate.status);
    // The core rejects the 13:00 start against the persisted 11:30 end on
    // both faces - the same 400 face.
    expect(honoUpdate.status).toBe(400);
    expect(effectUpdate.headers.get("x-kaneo-face")).toBe("effect");
    expect(norm(effectUpdateText)).toBe(norm(honoUpdateText));
    expect(sortedHeaders(effectUpdate)).toBe(sortedHeaders(honoUpdate));
  });

  it("error faces: validation 400, nonexistent-entry org-resolution 400, foreign-task 403 - both faces", async () => {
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

    // Missing startTime is the same validation-400.
    mockAuthenticatedSession(memberA.user);
    const honoInvalid = await honoFace(
      "/api/time-entry",
      jsonInit("POST", { taskId: taskA.id }),
    );
    const honoInvalidText = await honoInvalid.text();
    mockAuthenticatedSession(memberB.user);
    const effectInvalid = await effectFace(
      "/api/time-entry",
      jsonInit("POST", { taskId: taskB.id }),
    );
    const effectInvalidText = await effectInvalid.text();
    expect(effectInvalid.status).toBe(honoInvalid.status);
    expect(honoInvalid.status).toBe(400);
    expect(effectInvalid.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(["taskId"])(effectInvalidText)).toBe(
      normalizeBody(["taskId"])(honoInvalidText),
    );
    expect(sortedHeaders(effectInvalid)).toBe(sortedHeaders(honoInvalid));

    // GET /:id for a nonexistent entry is the org-resolution 400.
    mockAuthenticatedSession(memberA.user);
    const honoMissing = await honoFace("/api/time-entry/no-such-entry");
    const honoMissingText = await honoMissing.text();
    mockAuthenticatedSession(memberB.user);
    const effectMissing = await effectFace("/api/time-entry/no-such-entry");
    const effectMissingText = await effectMissing.text();
    expect(effectMissing.status).toBe(honoMissing.status);
    // A missing entry 400s through the org-resolution face on BOTH sides
    // (the lookup degrades to null before the core ever runs).
    expect(honoMissing.status).toBe(400);
    expect(effectMissing.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectMissingText)).toBe(
      normalizeBody([])(honoMissingText),
    );
    expect(sortedHeaders(effectMissing)).toBe(sortedHeaders(honoMissing));

    // Foreign-task create: memberB against memberA's task.
    mockAuthenticatedSession(memberB.user);
    const honoForeign = await honoFace(
      "/api/time-entry",
      jsonInit("POST", {
        taskId: taskA.id,
        startTime: "2026-12-19T09:00:00.000Z",
      }),
    );
    const honoForeignText = await honoForeign.text();
    mockAuthenticatedSession(memberB.user);
    const effectForeign = await effectFace(
      "/api/time-entry",
      jsonInit("POST", {
        taskId: taskA.id,
        startTime: "2026-12-19T09:00:00.000Z",
      }),
    );
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(honoForeign.status);
    expect(honoForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectForeignText)).toBe(
      normalizeBody([])(honoForeignText),
    );
    expect(sortedHeaders(effectForeign)).toBe(sortedHeaders(honoForeign));

    // endTime:"" must mean ABSENT (the hono truthiness conversion), not an
    // Invalid Date - the empty coercion parity pin.
    mockAuthenticatedSession(memberB.user);
    const honoEmpty = await honoFace(
      "/api/time-entry",
      jsonInit("POST", {
        taskId: taskB.id,
        startTime: "2026-12-19T09:00:00.000Z",
        endTime: "",
      }),
    );
    const honoEmptyText = await honoEmpty.text();
    mockAuthenticatedSession(memberB.user);
    const effectEmpty = await effectFace(
      "/api/time-entry",
      jsonInit("POST", {
        taskId: taskB.id,
        startTime: "2026-12-19T09:00:00.000Z",
        endTime: "",
      }),
    );
    const effectEmptyText = await effectEmpty.text();
    expect(effectEmpty.status).toBe(honoEmpty.status);
    expect(honoEmpty.status).toBe(200);
    expect(effectEmpty.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(["id", "taskId", "userId", "createdAt", "updatedAt"])(
      effectEmptyText.replace(/"2026-12-19[^"]*"/g, '"D"'),
    )).toBe(
      normalizeBody(["id", "taskId", "userId", "createdAt", "updatedAt"])(
        honoEmptyText.replace(/"2026-12-19[^"]*"/g, '"D"'),
      ),
    );
    expect(sortedHeaders(effectEmpty)).toBe(sortedHeaders(honoEmpty));
  });
});
