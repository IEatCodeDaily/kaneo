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
 * F2-final wave A3b wire contract (KFL-438, D1 evidence conversion):
 * time-entry (4 routes). Every case states its expected answer itself —
 * explicit status, body and the x-kaneo-face / content-type headers — with
 * writes read back from the database and volatile ids and timestamps
 * checked by type. The Date-coercion faces (startTime/endTime string ->
 * Date) are pinned by the happy paths.
 */

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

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

  it("lifecycle: create with Date coercion, list by task, get one, update", async () => {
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

    // POST / - the Date coercion faces.
    const createBody = {
      startTime: "2026-12-19T09:00:00.000Z",
      endTime: "2026-12-19T11:30:00.000Z",
      description: "A3b session",
    };
    mockAuthenticatedSession(member.user);
    const effectCreate = await effectFace(
      "/api/time-entry",
      jsonInit("POST", { taskId: task.id, ...createBody }),
    );
    const effectCreateText = await effectCreate.text();
    expect(effectCreate.status).toBe(200);
    expect(effectCreate.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectCreate.headers.get("content-type")).toBe("application/json");
    const entry = JSON.parse(effectCreateText) as Record<string, unknown>;
    expect(entry).toMatchObject({
      taskId: task.id,
      description: "A3b session",
    });
    // The Date coercion is pinned exactly: the stored Date re-serializes
    // to the same UTC instant the client sent.
    expect(entry.startTime).toBe("2026-12-19T09:00:00.000Z");
    expect(entry.endTime).toBe("2026-12-19T11:30:00.000Z");
    expectVolatileFields(entry, ["id", "createdAt", "updatedAt"]);
    const persisted = await db
      .select()
      .from(schema.timeEntryTable)
      .where(eq(schema.timeEntryTable.id, String(entry.id)))
      .limit(1);
    expect(persisted[0]).toMatchObject({ taskId: task.id });
    expect(persisted[0]?.startTime?.toISOString()).toBe(
      "2026-12-19T09:00:00.000Z",
    );

    // GET /task/:taskId - the task-scoped list.
    mockAuthenticatedSession(member.user);
    const effectList = await effectFace(`/api/time-entry/task/${task.id}`);
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    const list = JSON.parse(effectListText) as Record<string, unknown>[];
    expect(list.length).toBe(1);
    expect(list[0]).toMatchObject({ id: entry.id, taskId: task.id });

    // GET /:id - the single-entry fetch.
    mockAuthenticatedSession(member.user);
    const effectGet = await effectFace(`/api/time-entry/${entry.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectGetText)).toMatchObject({
      id: entry.id,
      taskId: task.id,
      startTime: "2026-12-19T09:00:00.000Z",
    });

    // PUT /:id - the update core rejects the 13:00 start against the
    // persisted 11:30 end: the same 400 face.
    const updateInit = jsonInit("PUT", {
      startTime: "2026-12-19T13:00:00.000Z",
      description: "A3b updated",
    });
    mockAuthenticatedSession(member.user);
    const effectUpdate = await effectFace(
      `/api/time-entry/${entry.id}`,
      updateInit,
    );
    const effectUpdateText = await effectUpdate.text();
    expect(effectUpdate.status).toBe(400);
    expect(effectUpdate.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectUpdateText).toBe(
      "Start time cannot be after end time. Please adjust the time range.",
    );
  });

  it("error faces: validation 400, nonexistent-entry org-resolution 400, foreign-task 403", async () => {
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

    // Missing startTime is the validation-400.
    mockAuthenticatedSession(member.user);
    const effectInvalid = await effectFace(
      "/api/time-entry",
      jsonInit("POST", { taskId: task.id }),
    );
    const effectInvalidText = await effectInvalid.text();
    expect(effectInvalid.status).toBe(400);
    expect(effectInvalid.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectInvalidText)).toMatchObject({ success: false });

    // GET /:id for a nonexistent entry is the org-resolution 400 (the
    // lookup degrades to null before the core ever runs).
    mockAuthenticatedSession(member.user);
    const effectMissing = await effectFace("/api/time-entry/no-such-entry");
    const effectMissingText = await effectMissing.text();
    expect(effectMissing.status).toBe(400);
    expect(effectMissing.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectMissingText).toBe("Organization ID could not be determined");

    // Foreign-task create: a non-member against member's task.
    const foreign = await createOrganizationMember({ role: "admin" });
    mockAuthenticatedSession(foreign.user);
    const foreignInit = jsonInit("POST", {
      taskId: task.id,
      startTime: "2026-12-19T09:00:00.000Z",
    });
    const effectForeign = await effectFace("/api/time-entry", foreignInit);
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectForeignText).toBe(
      "You don't have access to this organization",
    );

    // endTime:"" must mean ABSENT, not an Invalid Date - the empty
    // coercion pin.
    mockAuthenticatedSession(member.user);
    const emptyInit = jsonInit("POST", {
      taskId: task.id,
      startTime: "2026-12-19T09:00:00.000Z",
      endTime: "",
    });
    const effectEmpty = await effectFace("/api/time-entry", emptyInit);
    const effectEmptyText = await effectEmpty.text();
    expect(effectEmpty.status).toBe(200);
    expect(effectEmpty.headers.get("x-kaneo-face")).toBe("effect");
    const emptyEntry = JSON.parse(effectEmptyText) as Record<string, unknown>;
    expect(emptyEntry.startTime).toBe("2026-12-19T09:00:00.000Z");
    expect(emptyEntry.endTime).toBeNull();
  });
});
