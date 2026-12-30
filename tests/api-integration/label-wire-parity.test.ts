import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "./helpers/fixtures";

/**
 * F2a wire contract (KFL-436, D1 evidence conversion): the Effect HttpApi
 * face of /api/label/* states every expected answer itself — explicit
 * status, body and the x-kaneo-face / content-type headers — on every face
 * of the contract (happy, 401, 403, 404-typed, validation-400,
 * org-resolution-400, the org-guard missing-row 400). Writes are read back
 * from the database; volatile ids and timestamps are checked by type.
 */

const effectFace = (path: string, init?: RequestInit) =>
  createApp().app.request(path, init);

type LabelRow = {
  id: string;
  name: string;
  color: string;
  source: string;
  organizationId: string;
  taskId: string | null;
  createdAt: string;
  updatedAt: string;
};

/**
 * Whole-body expectation helper: ids and timestamps are pinned by type
 * (expect.any(String)), every other field by value.
 */
const volatile = (fields: readonly string[]) =>
  Object.fromEntries(fields.map((field) => [field, expect.any(String)]));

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

describe("API integration: label wire parity (Effect HttpApi)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("create: member gets the created row", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    // A distinctive name: a same-name second insert would resolve through
    // create's existing-row fallback and mask the create wire (review SF3).
    // The row is asserted persisted.
    const initFor = (name: string): RequestInit => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        color: "#ef4444",
        organizationId: member.organization.id,
      }),
    });
    const effect = await effectFace("/api/label", initFor("Bug-effect"));
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toEqual({
      id: expect.any(String),
      name: "Bug-effect",
      color: "#ef4444",
      source: "kaneo",
      organizationId: member.organization.id,
      taskId: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persistedEffect = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, row.id),
    });
    expect(persistedEffect).toMatchObject({
      name: "Bug-effect",
      color: "#ef4444",
      organizationId: member.organization.id,
    });
  });

  it("mount: declared label routes are served by the Effect face", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const app = createApp().app;
    const response = await app.request(
      `/api/label/organization/${member.organization.id}`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(await response.text())).toEqual([]);
  });

  it("mount: unknown /api/label shapes are the 404 miss face", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const app = createApp().app;
    const response = await app.request("/api/label/no-such-shape", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("x-kaneo-face")).toBeNull();
    expect(await response.text()).toBe("404 Not Found");
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=UTF-8",
    );
  });

  it("create: unauthenticated is 401 Unauthorized", async () => {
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
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(401);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Unauthorized");
  });

  it("create: outsider is 403", async () => {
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
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(403);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("You don't have access to this organization");
  });

  it("create: invalid body is the validation-400 JSON", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const invalidBody = { name: 123, color: "#ef4444" };
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(invalidBody),
    };
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual({
      data: invalidBody,
      error: [
        {
          kind: "schema",
          type: "string",
          input: 123,
          expected: "string",
          received: "123",
          message: "Invalid type: Expected string but received 123",
          path: [
            {
              type: "object",
              origin: "value",
              input: invalidBody,
              key: "name",
              value: 123,
            },
          ],
        },
        {
          kind: "schema",
          type: "object",
          expected: '"organizationId"',
          received: "undefined",
          message:
            'Invalid key: Expected "organizationId" but received undefined',
          path: [
            {
              type: "object",
              origin: "key",
              input: invalidBody,
              key: "organizationId",
            },
          ],
        },
      ],
      success: false,
    });
  });

  it("create: malformed JSON body is the malformed-400 text", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    };
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Malformed JSON in request body");
  });

  it("create: unknown taskId is the typed 404 Task not found", async () => {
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
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(404);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Task not found");
  });

  it("get by id: happy row matches", async () => {
    const member = await createOrganizationMember();
    const label = await seedLabel(member.organization.id, "parity", "#123456");
    mockAuthenticatedSession(member.user);
    const effect = await effectFace(`/api/label/${label.id}`);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toEqual({
      id: label.id,
      name: "parity",
      color: "#123456",
      source: "kaneo",
      organizationId: member.organization.id,
      taskId: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
  });

  it("get by id: missing row is the org-guard 400", async () => {
    const member = await createOrganizationMember();
    await seedLabel(member.organization.id);
    mockAuthenticatedSession(member.user);
    // The current contract: orgAccess guards /:id BEFORE the core runs, so
    // an unresolvable label id is the org-resolution 400 (the
    // core-level empty-200 seam stays pinned in platform-parity.test.ts).
    const effect = await effectFace("/api/label/no-such-label");
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Organization ID could not be determined");
  });

  it("list by organization matches", async () => {
    const member = await createOrganizationMember();
    await seedLabel(member.organization.id, "one", "#111111");
    await seedLabel(member.organization.id, "two", "#222222");
    mockAuthenticatedSession(member.user);
    const effect = await effectFace(
      `/api/label/organization/${member.organization.id}`,
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const rows = JSON.parse(effectText) as LabelRow[];
    expect(rows).toEqual([
      {
        id: expect.any(String),
        name: "one",
        color: "#111111",
        source: "kaneo",
        organizationId: member.organization.id,
        taskId: null,
        ...volatile(["createdAt", "updatedAt"]),
      },
      {
        id: expect.any(String),
        name: "two",
        color: "#222222",
        source: "kaneo",
        organizationId: member.organization.id,
        taskId: null,
        ...volatile(["createdAt", "updatedAt"]),
      },
    ]);
  });

  it("list by task matches", async () => {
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
    const effect = await effectFace(`/api/label/task/${task.id}`);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const rows = JSON.parse(effectText) as LabelRow[];
    expect(rows).toEqual([
      {
        id: label.id,
        name: "bug",
        color: "#f00",
        source: "kaneo",
        organizationId: member.organization.id,
        taskId: task.id,
        ...volatile(["createdAt", "updatedAt"]),
      },
    ]);
  });

  it("list by unknown task is the org-resolution 400", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const effect = await effectFace("/api/label/task/no-such-task");
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Organization ID could not be determined");
  });

  it("update: happy matches", async () => {
    const member = await createOrganizationMember();
    const label = await seedLabel(member.organization.id, "before", "#000");
    mockAuthenticatedSession(member.user);
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "after", color: "#fff" }),
    };
    const effect = await effectFace(`/api/label/${label.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toEqual({
      id: label.id,
      name: "after",
      color: "#fff",
      source: "kaneo",
      organizationId: member.organization.id,
      taskId: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persisted = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, label.id),
    });
    expect(persisted).toMatchObject({ name: "after", color: "#fff" });
  });

  it("update: invalid body is the validation-400 JSON", async () => {
    const member = await createOrganizationMember();
    const label = await seedLabel(member.organization.id);
    mockAuthenticatedSession(member.user);
    const invalidBody = { name: "only-name" };
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(invalidBody),
    };
    const effect = await effectFace(`/api/label/${label.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual({
      data: invalidBody,
      error: [
        {
          kind: "schema",
          type: "object",
          expected: '"color"',
          received: "undefined",
          message: 'Invalid key: Expected "color" but received undefined',
          path: [
            {
              type: "object",
              origin: "key",
              input: invalidBody,
              key: "color",
            },
          ],
        },
      ],
      success: false,
    });
  });

  it("delete: happy matches", async () => {
    const member = await createOrganizationMember();
    // Independent seeds: the first face's delete destroys the row the
    // second face would target, so each face deletes its own row.
    const seed = await seedLabel(member.organization.id, "doomed-e", "#666");
    mockAuthenticatedSession(member.user);
    const effect = await effectFace(`/api/label/${seed.id}`, {
      method: "DELETE",
    });
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toEqual({
      id: seed.id,
      name: "doomed-e",
      color: "#666",
      source: "kaneo",
      organizationId: member.organization.id,
      taskId: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const gone = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, seed.id),
    });
    expect(gone).toBeUndefined();
  });

  it("attach to task: happy matches", async () => {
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
    const effect = await effectFace(`/api/label/${label.id}/task`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toEqual({
      id: label.id,
      name: "bug",
      color: "#f00",
      source: "kaneo",
      organizationId: member.organization.id,
      taskId: task.id,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persisted = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, label.id),
    });
    expect(persisted?.taskId).toBe(task.id);
  });

  it("attach to task: unknown label is the org-resolution 400", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId: "whatever" }),
    };
    const effect = await effectFace("/api/label/no-such-label/task", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Organization ID could not be determined");
  });

  it("detach from task: happy matches", async () => {
    const member = await createOrganizationMember();
    const { board, columns } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const task = await createTask(member.user.id, board.id, columns.todo.id);
    // Independent seeds: detaching twice would leave the second face
    // observing already-mutated state (the detach core 400s when the label
    // is no longer attached).
    const seed = await seedLabel(member.organization.id, "hooked-e", "#345");
    await db
      .update(schema.labelTable)
      .set({ taskId: task.id })
      .where(eq(schema.labelTable.id, seed.id));
    mockAuthenticatedSession(member.user);
    const effect = await effectFace(`/api/label/${seed.id}/task`, {
      method: "DELETE",
    });
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toEqual({
      id: seed.id,
      name: "hooked-e",
      color: "#345",
      source: "kaneo",
      organizationId: member.organization.id,
      taskId: null,
      ...volatile(["createdAt", "updatedAt"]),
    });
    const persisted = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, seed.id),
    });
    expect(persisted?.taskId).toBeNull();
  });
});
