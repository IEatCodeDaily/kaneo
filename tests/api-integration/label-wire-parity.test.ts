import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { labelWireHandler } from "../../apps/api/src/effect/http/serve";
import { createApp } from "../../apps/api/src/index";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "./helpers/fixtures";

/**
 * F2a wire parity (KFL-436): the Effect HttpApi face of /api/label/* must
 * answer byte-identically to the Hono face it shadows — same status, same
 * body bytes, same content-type — on every face of the contract (happy,
 * 401, 403, 404-typed, validation-400, org-resolution-400 and the
 * empty-200 missing-row seam). Each case drives BOTH faces against the
 * same fixtures and asserts the raw responses are equal.
 */

const honoFace = (path: string, init?: RequestInit) =>
  createApp().app.request(path, init);

const effectFace = (path: string, init?: RequestInit) =>
  labelWireHandler(new Request(`http://localhost${path}`, init));

async function expectWireParity(path: string, init?: RequestInit) {
  const hono = await honoFace(path, init);
  const effect = await effectFace(path, init);
  const [honoBody, effectBody] = await Promise.all([
    hono.text(),
    effect.text(),
  ]);
  expect(effect.status).toBe(hono.status);
  expect(effectBody).toBe(honoBody);
  expect(effect.headers.get("content-type")).toBe(
    hono.headers.get("content-type"),
  );
  return { honoBody, honoStatus: hono.status };
}

async function createTask(memberId: string, boardId: string, columnId: string) {
  const inserted = await db
    .insert(schema.taskTable)
    .values({
      boardId,
      userId: memberId,
      title: "Label parity task",
      status: "to-do",
      columnId,
      priority: "medium",
      number: 1,
      position: 1,
    })
    .returning();
  const task = inserted[0];
  if (!task) throw new Error("task insert failed");
  return task;
}

async function seedLabel(organizationId: string, name = "bug", color = "#f00") {
  const inserted = await db
    .insert(schema.labelTable)
    .values({ organizationId, name, color })
    .returning();
  const row = inserted[0];
  if (!row) throw new Error("label insert failed");
  return row;
}

describe("API integration: label wire parity (Hono vs Effect HttpApi)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("create: member gets the created row on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Bug",
        color: "#ef4444",
        organizationId: member.organization.id,
      }),
    };
    const { honoBody } = await expectWireParity("/api/label", init);
    const row = JSON.parse(honoBody) as { id: string };
    const persisted = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, row.id),
    });
    expect(persisted).toMatchObject({ name: "Bug", color: "#ef4444" });
  });

  it("create: unauthenticated is 401 Unauthorized on both faces", async () => {
    mockAnonymousSession();
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Bug",
        color: "#ff0000",
        organizationId: "organization-missing",
      }),
    };
    const { honoBody, honoStatus } = await expectWireParity("/api/label", init);
    expect(honoStatus).toBe(401);
    expect(honoBody).toBe("Unauthorized");
  });

  it("create: outsider is 403 on both faces", async () => {
    const member = await createOrganizationMember();
    const insertedOutsiders = await db
      .insert(schema.userTable)
      .values({
        id: "user-wire-outsider",
        email: "user-wire-outsider@example.com",
        emailVerified: true,
        name: "Wire Outsider",
      })
      .returning();
    const outsider = insertedOutsiders[0];
    if (!outsider) throw new Error("outsider insert failed");
    mockAuthenticatedSession(outsider);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Blocked",
        color: "#6b7280",
        organizationId: member.organization.id,
      }),
    };
    const { honoBody, honoStatus } = await expectWireParity("/api/label", init);
    expect(honoStatus).toBe(403);
    expect(honoBody).toBe("You don't have access to this organization");
  });

  it("create: invalid body is the validation-400 JSON on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: 123, color: "#ef4444" }),
    };
    const { honoBody, honoStatus } = await expectWireParity("/api/label", init);
    expect(honoStatus).toBe(400);
    expect(JSON.parse(honoBody)).toMatchObject({ success: false });
  });

  it("create: malformed JSON body matches on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    };
    const { honoStatus } = await expectWireParity("/api/label", init);
    expect(honoStatus).toBe(400);
  });

  it("create: unknown taskId is the typed 404 Task not found on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "WithTask",
        color: "#000000",
        organizationId: member.organization.id,
        taskId: "task-does-not-exist",
      }),
    };
    const { honoBody, honoStatus } = await expectWireParity("/api/label", init);
    expect(honoStatus).toBe(404);
    expect(honoBody).toBe("Task not found");
  });

  it("get by id: happy row matches on both faces", async () => {
    const member = await createOrganizationMember();
    const label = await seedLabel(member.organization.id, "parity", "#123456");
    mockAuthenticatedSession(member.user);
    await expectWireParity(`/api/label/${label.id}`);
  });

  it("get by id: missing row is the empty-200 seam on both faces", async () => {
    const member = await createOrganizationMember();
    await seedLabel(member.organization.id);
    mockAuthenticatedSession(member.user);
    const { honoBody, honoStatus } = await expectWireParity(
      "/api/label/no-such-label",
    );
    expect(honoStatus).toBe(200);
    expect(honoBody).toBe("");
  });

  it("list by organization matches on both faces", async () => {
    const member = await createOrganizationMember();
    await seedLabel(member.organization.id, "one", "#111111");
    await seedLabel(member.organization.id, "two", "#222222");
    mockAuthenticatedSession(member.user);
    await expectWireParity(`/api/label/organization/${member.organization.id}`);
  });

  it("list by task matches on both faces", async () => {
    const member = await createOrganizationMember();
    const { board, columns } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const task = await createTask(member.user.id, board.id, columns.todo.id);
    const label = await seedLabel(member.organization.id);
    await db
      .update(schema.labelTable)
      .set({ taskId: task.id })
      .where(eq(schema.labelTable.id, label.id));
    mockAuthenticatedSession(member.user);
    await expectWireParity(`/api/label/task/${task.id}`);
  });

  it("list by unknown task is the org-resolution 400 on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const { honoBody, honoStatus } = await expectWireParity(
      "/api/label/task/no-such-task",
    );
    expect(honoStatus).toBe(400);
    expect(honoBody).toBe("Organization ID could not be determined");
  });

  it("update: happy matches on both faces", async () => {
    const member = await createOrganizationMember();
    const label = await seedLabel(member.organization.id, "before", "#000");
    mockAuthenticatedSession(member.user);
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "after", color: "#fff" }),
    };
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/label/${label.id}`,
      init,
    );
    expect(honoStatus).toBe(200);
    expect(JSON.parse(honoBody)).toMatchObject({
      name: "after",
      color: "#fff",
    });
  });

  it("update: invalid body is the validation-400 JSON on both faces", async () => {
    const member = await createOrganizationMember();
    const label = await seedLabel(member.organization.id);
    mockAuthenticatedSession(member.user);
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "only-name" }),
    };
    const { honoStatus } = await expectWireParity(
      `/api/label/${label.id}`,
      init,
    );
    expect(honoStatus).toBe(400);
  });

  it("delete: happy matches on both faces", async () => {
    const member = await createOrganizationMember();
    const label = await seedLabel(member.organization.id, "doomed", "#666");
    mockAuthenticatedSession(member.user);
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/label/${label.id}`,
      { method: "DELETE" },
    );
    expect(honoStatus).toBe(200);
    const gone = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, label.id),
    });
    expect(gone).toBeUndefined();
    expect(honoBody).toBe(JSON.stringify(gone));
  });

  it("attach to task: happy matches on both faces", async () => {
    const member = await createOrganizationMember();
    const { board, columns } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const task = await createTask(member.user.id, board.id, columns.todo.id);
    const label = await seedLabel(member.organization.id);
    mockAuthenticatedSession(member.user);
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId: task.id }),
    };
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/label/${label.id}/task`,
      init,
    );
    expect(honoStatus).toBe(200);
    expect(JSON.parse(honoBody)).toMatchObject({ taskId: task.id });
  });

  it("attach to task: unknown label is the org-resolution 400 on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const { honoBody, honoStatus } = await expectWireParity(
      "/api/label/no-such-label/task",
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ taskId: "whatever" }),
      },
    );
    expect(honoStatus).toBe(400);
    expect(honoBody).toBe("Organization ID could not be determined");
  });

  it("detach from task: happy matches on both faces", async () => {
    const member = await createOrganizationMember();
    const { board, columns } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const task = await createTask(member.user.id, board.id, columns.todo.id);
    const label = await seedLabel(member.organization.id, "hooked", "#345");
    await db
      .update(schema.labelTable)
      .set({ taskId: task.id })
      .where(eq(schema.labelTable.id, label.id));
    mockAuthenticatedSession(member.user);
    const { honoStatus } = await expectWireParity(
      `/api/label/${label.id}/task`,
      { method: "DELETE" },
    );
    expect(honoStatus).toBe(200);
    const persisted = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, label.id),
    });
    expect(persisted?.taskId).toBeNull();
  });
});
