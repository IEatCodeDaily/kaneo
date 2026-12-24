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
 * F2-final wave A3b wire contract (KFL-438, D1 evidence conversion):
 * time-entry (4 routes). Every case states its expected answer itself —
 * explicit status, body and the x-kaneo-face / content-type headers — with
 * writes read back from the database and volatile ids and timestamps
 * checked by type. The Date-coercion faces (startTime/endTime string ->
 * Date) are pinned by the happy paths. While Hono still exists, each case
 * also proves the written values are what the legacy Hono face answers
 * (honoProof); that proof block goes with Hono in D1's removal commit.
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
      title: "A3b task",
      number,
      position: 0,
    })
    .returning();
  const task = inserted[0];
  if (!task) throw new Error("task insert failed");
  return task;
}

const entryVolatile = ["id", "taskId", "userId", "createdAt", "updatedAt"];

describe("API integration: F2-final wave A3b wire parity (time-entry)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("lifecycle: create with Date coercion, list by task, get one, update - both faces", async () => {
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
    mockAuthenticatedSession(proofMember.user);
    const proofCreate = await honoProof(
      "/api/time-entry",
      jsonInit("POST", { taskId: proofTask.id, ...createBody }),
      effectCreate,
      effectCreateText,
      entryVolatile,
    );
    const proofEntry = JSON.parse(proofCreate.text) as { id: string };

    // GET /task/:taskId - the task-scoped list.
    mockAuthenticatedSession(member.user);
    const effectList = await effectFace(`/api/time-entry/task/${task.id}`);
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    const list = JSON.parse(effectListText) as Record<string, unknown>[];
    expect(list.length).toBe(1);
    expect(list[0]).toMatchObject({ id: entry.id, taskId: task.id });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/time-entry/task/${proofTask.id}`,
      undefined,
      effectList,
      effectListText,
      entryVolatile,
    );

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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/time-entry/${proofEntry.id}`,
      undefined,
      effectGet,
      effectGetText,
      entryVolatile,
    );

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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/time-entry/${proofEntry.id}`,
      updateInit,
      effectUpdate,
      effectUpdateText,
    );
  });

  it("error faces: validation 400, nonexistent-entry org-resolution 400, foreign-task 403 - both faces", async () => {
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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/time-entry",
      jsonInit("POST", { taskId: proofTask.id }),
      effectInvalid,
      effectInvalidText,
      ["taskId"],
    );

    // GET /:id for a nonexistent entry is the org-resolution 400 (the
    // lookup degrades to null before the core ever runs).
    mockAuthenticatedSession(member.user);
    const effectMissing = await effectFace("/api/time-entry/no-such-entry");
    const effectMissingText = await effectMissing.text();
    expect(effectMissing.status).toBe(400);
    expect(effectMissing.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectMissingText).toBe("Organization ID could not be determined");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      "/api/time-entry/no-such-entry",
      undefined,
      effectMissing,
      effectMissingText,
    );

    // Foreign-task create: proofMember against member's task.
    mockAuthenticatedSession(proofMember.user);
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
    await honoProof(
      "/api/time-entry",
      foreignInit,
      effectForeign,
      effectForeignText,
    );

    // endTime:"" must mean ABSENT (the hono truthiness conversion), not an
    // Invalid Date - the empty coercion pin.
    mockAuthenticatedSession(proofMember.user);
    const emptyInit = jsonInit("POST", {
      taskId: proofTask.id,
      startTime: "2026-12-19T09:00:00.000Z",
      endTime: "",
    });
    const effectEmpty = await effectFace("/api/time-entry", emptyInit);
    const effectEmptyText = await effectEmpty.text();
    expect(effectEmpty.status).toBe(200);
    expect(effectEmpty.headers.get("x-kaneo-face")).toBe("effect");
    const emptyEntry = JSON.parse(effectEmptyText) as Record<string, unknown>;
    expect(emptyEntry).toMatchObject({ taskId: proofTask.id });
    expect(emptyEntry.startTime).toBe("2026-12-19T09:00:00.000Z");
    expect(emptyEntry.endTime).toBeNull();
    await honoProof(
      "/api/time-entry",
      emptyInit,
      effectEmpty,
      effectEmptyText,
      entryVolatile,
    );
  });
});
