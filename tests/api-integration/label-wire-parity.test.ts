import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { createLegacyHonoApp } from "../../apps/api/src/legacy-hono-app";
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
 * While Hono still exists, each case also proves the written values are
 * what the legacy Hono face answers (honoProof); that proof block goes with
 * Hono in D1's removal commit.
 */

const honoFace = (path: string, init?: RequestInit) =>
  createLegacyHonoApp({ effectWireFaces: false }).app.request(path, init);

const effectFace = (path: string, init?: RequestInit) =>
  createApp().app.request(path, init);

const sortedHeaders = (response: Response): string =>
  [...response.headers.entries()]
    .filter(([key]) => key !== "x-kaneo-face")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");

const normalizeBody =
  (fields: readonly string[]) =>
  (body: string): string => {
    let out = body;
    for (const field of fields) {
      out = out.replace(new RegExp(`"${field}":"[^"]*"`), `"${field}":"V"`);
    }
    return out;
  };

/**
 * D1 proof step (deleted with Hono): the legacy face must answer the same
 * status, headers and body (volatile values normalized away) as the
 * explicit expectations asserted on the Effect face.
 */
async function honoProof(
  path: string,
  init: RequestInit | undefined,
  effect: Response,
  effectText: string,
  volatileFields: readonly string[] = [],
) {
  const hono = await honoFace(path, init);
  expect(hono.status).toBe(effect.status);
  expect(sortedHeaders(hono)).toBe(sortedHeaders(effect));
  expect(normalizeBody(volatileFields)(await hono.text())).toBe(
    normalizeBody(volatileFields)(effectText),
  );
}

type LabelRow = {
  id: string;
  name: string;
  color: string;
  organizationId: string;
  taskId: string | null;
  createdAt: string;
  updatedAt: string;
};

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

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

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
    // Independent names per face: a same-name second insert would resolve
    // through create's existing-row fallback and mask the create wire
    // (review SF3). Each row is asserted persisted.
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
    expect(row).toMatchObject({
      name: "Bug-effect",
      color: "#ef4444",
      organizationId: member.organization.id,
      taskId: null,
    });
    expectVolatileFields(row, ["id", "createdAt", "updatedAt"]);
    const persistedEffect = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, row.id),
    });
    expect(persistedEffect).toMatchObject({
      name: "Bug-effect",
      color: "#ef4444",
      organizationId: member.organization.id,
    });
    await honoProof("/api/label", initFor("Bug-hono"), effect, effectText, [
      "id",
      "createdAt",
      "updatedAt",
      "name",
    ]);
    const persistedHono = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.name, "Bug-hono"),
    });
    expect(persistedHono).toMatchObject({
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
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(401);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Unauthorized");
    await honoProof("/api/label", init, effect, effectText);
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
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(403);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("You don't have access to this organization");
    await honoProof("/api/label", init, effect, effectText);
  });

  it("create: invalid body is the validation-400 JSON on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: 123, color: "#ef4444" }),
    };
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toMatchObject({ success: false });
    await honoProof("/api/label", init, effect, effectText);
  });

  it("create: malformed JSON body is the malformed-400 text on both faces", async () => {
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
    await honoProof("/api/label", init, effect, effectText);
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
    const effect = await effectFace("/api/label", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(404);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Task not found");
    await honoProof("/api/label", init, effect, effectText);
  });

  it("get by id: happy row matches on both faces", async () => {
    const member = await createOrganizationMember();
    const label = await seedLabel(member.organization.id, "parity", "#123456");
    mockAuthenticatedSession(member.user);
    const effect = await effectFace(`/api/label/${label.id}`);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toMatchObject({
      id: label.id,
      name: "parity",
      color: "#123456",
      organizationId: member.organization.id,
      taskId: null,
    });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
    await honoProof(`/api/label/${label.id}`, undefined, effect, effectText);
  });

  it("get by id: missing row is the org-guard 400 on both faces", async () => {
    const member = await createOrganizationMember();
    await seedLabel(member.organization.id);
    mockAuthenticatedSession(member.user);
    // The current contract: orgAccess guards /:id BEFORE the core runs, so
    // an unresolvable label id is the org-resolution 400 on both faces (the
    // core-level empty-200 seam stays pinned in platform-parity.test.ts).
    const effect = await effectFace("/api/label/no-such-label");
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Organization ID could not be determined");
    await honoProof("/api/label/no-such-label", undefined, effect, effectText);
  });

  it("list by organization matches on both faces", async () => {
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
    expect(rows.length).toBe(2);
    expect(rows.map((row) => row.name).sort()).toEqual(["one", "two"]);
    expect(rows.map((row) => row.color).sort()).toEqual(["#111111", "#222222"]);
    for (const row of rows) {
      expectVolatileFields(row, ["id", "createdAt", "updatedAt"]);
    }
    await honoProof(
      `/api/label/organization/${member.organization.id}`,
      undefined,
      effect,
      effectText,
    );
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
    const effect = await effectFace(`/api/label/task/${task.id}`);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const rows = JSON.parse(effectText) as LabelRow[];
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({
      id: label.id,
      name: "bug",
      color: "#f00",
      organizationId: member.organization.id,
      taskId: task.id,
    });
    expectVolatileFields(rows[0] ?? {}, ["createdAt", "updatedAt"]);
    await honoProof(
      `/api/label/task/${task.id}`,
      undefined,
      effect,
      effectText,
    );
  });

  it("list by unknown task is the org-resolution 400 on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const effect = await effectFace("/api/label/task/no-such-task");
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Organization ID could not be determined");
    await honoProof(
      "/api/label/task/no-such-task",
      undefined,
      effect,
      effectText,
    );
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
    const effect = await effectFace(`/api/label/${label.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toMatchObject({
      id: label.id,
      name: "after",
      color: "#fff",
      organizationId: member.organization.id,
    });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
    const persisted = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, label.id),
    });
    expect(persisted).toMatchObject({ name: "after", color: "#fff" });
    // The Hono proof updates its own row with its own target name (a
    // second write of the SAME name would hit the org+name unique slot the
    // effect write just took).
    const proofLabel = await seedLabel(
      member.organization.id,
      "before-h",
      "#000",
    );
    await honoProof(
      `/api/label/${proofLabel.id}`,
      jsonInit("PUT", { name: "after-h", color: "#fff" }),
      effect,
      effectText,
      ["id", "createdAt", "updatedAt", "name"],
    );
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
    const effect = await effectFace(`/api/label/${label.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectText)).toMatchObject({ success: false });
    await honoProof(`/api/label/${label.id}`, init, effect, effectText);
  });

  it("delete: happy matches on both faces", async () => {
    const member = await createOrganizationMember();
    // Independent seeds: the first face's delete destroys the row the
    // second face would target, so each face deletes its own row.
    const proofSeed = await seedLabel(
      member.organization.id,
      "doomed-h",
      "#666",
    );
    const seed = await seedLabel(member.organization.id, "doomed-e", "#666");
    mockAuthenticatedSession(member.user);
    const effect = await effectFace(`/api/label/${seed.id}`, {
      method: "DELETE",
    });
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const row = JSON.parse(effectText) as LabelRow;
    expect(row).toMatchObject({
      id: seed.id,
      name: "doomed-e",
      color: "#666",
      organizationId: member.organization.id,
    });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
    const gone = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, seed.id),
    });
    expect(gone).toBeUndefined();
    await honoProof(
      `/api/label/${proofSeed.id}`,
      { method: "DELETE" },
      effect,
      effectText,
      ["id", "createdAt", "updatedAt", "name"],
    );
  });

  it("attach to task: happy matches on both faces", async () => {
    const member = await createOrganizationMember();
    const { board, columns } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const task = await createTask(member.user.id, board.id, columns.todo.id);
    const label = await seedLabel(member.organization.id);
    const proofLabel = await seedLabel(member.organization.id, "hook-proof");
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
    expect(row).toMatchObject({ id: label.id, taskId: task.id });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
    const persisted = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, label.id),
    });
    expect(persisted?.taskId).toBe(task.id);
    await honoProof(
      `/api/label/${proofLabel.id}/task`,
      init,
      effect,
      effectText,
      ["id", "createdAt", "updatedAt", "name"],
    );
  });

  it("attach to task: unknown label is the org-resolution 400 on both faces", async () => {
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
    await honoProof("/api/label/no-such-label/task", init, effect, effectText);
  });

  it("detach from task: happy matches on both faces", async () => {
    const member = await createOrganizationMember();
    const { board, columns } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const task = await createTask(member.user.id, board.id, columns.todo.id);
    // Independent seeds: detaching twice would leave the second face
    // observing already-mutated state (the detach core 400s when the label
    // is no longer attached).
    const proofSeed = await seedLabel(
      member.organization.id,
      "hooked-h",
      "#345",
    );
    await db
      .update(schema.labelTable)
      .set({ taskId: task.id })
      .where(eq(schema.labelTable.id, proofSeed.id));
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
    expect(row).toMatchObject({ id: seed.id, taskId: null });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
    const persisted = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, seed.id),
    });
    expect(persisted?.taskId).toBeNull();
    await honoProof(
      `/api/label/${proofSeed.id}/task`,
      { method: "DELETE" },
      effect,
      effectText,
      ["id", "createdAt", "updatedAt", "name"],
    );
  });
});
