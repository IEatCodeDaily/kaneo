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
 * F2a wire parity (KFL-436): the Effect HttpApi face of /api/label/* must
 * answer identically to the Hono face it shadows — same status, same body
 * bytes, same headers — on every face of the contract (happy, 401, 403,
 * 404-typed, validation-400, org-resolution-400, the org-guard missing-row
 * 400). BOTH faces are driven through the REAL app chain
 * (createApp().app.request): the effect app carries the dual-serve
 * dispatch middleware behind the app-level CORS + cross-site guards; the
 * hono app ({effectWireFaces:false}) serves the Hono routes only. The only
 * header that may differ is x-kaneo-face (which face served).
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

/**
 * Mutating endpoints run once per face against shared state, so per-call
 * volatile values (updatedAt on a second write; id/createdAt/updatedAt on
 * independent seeds for state-destroying calls) can never be byte-equal.
 * The parity pin for those cases compares status + content-type + body
 * bytes with the volatile VALUES normalized away — key order, field set,
 * shape and encoding stay pinned.
 */
const normalizeBody =
  (fields: readonly string[]) =>
  (body: string): string => {
    let out = body;
    for (const field of fields) {
      out = out.replace(new RegExp(`"${field}":"[^"]*"`), `"${field}":"V"`);
    }
    return out;
  };

async function expectWireParity(
  path: string,
  init?: RequestInit,
  volatileFields: readonly string[] = [],
) {
  const hono = await honoFace(path, init);
  const effect = await effectFace(path, init);
  const [honoBody, effectBody] = await Promise.all([
    hono.text(),
    effect.text(),
  ]);
  expect(effect.status).toBe(hono.status);
  // Every parity case must actually exercise the Effect face through the
  // mount; otherwise the suite degenerates to Hono-vs-Hono.
  expect(effect.headers.get("x-kaneo-face")).toBe("effect");
  expect(normalizeBody(volatileFields)(effectBody)).toBe(
    normalizeBody(volatileFields)(honoBody),
  );
  expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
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
    // Independent names per face: a same-name second insert would resolve
    // through create's existing-row fallback and mask the create wire
    // behind the first face's row (review SF3). The name value is volatile
    // per fixture and normalized away; each row is asserted persisted.
    const initFor = (name: string): RequestInit => ({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        color: "#ef4444",
        organizationId: member.organization.id,
      }),
    });
    const hono = await honoFace("/api/label", initFor("Bug-hono"));
    const effect = await effectFace("/api/label", initFor("Bug-effect"));
    const [honoBody, effectBody] = await Promise.all([
      hono.text(),
      effect.text(),
    ]);
    expect(effect.status).toBe(hono.status);
    expect(effect.status).toBe(200);
    expect(
      normalizeBody(["id", "createdAt", "updatedAt", "name"])(effectBody),
    ).toBe(normalizeBody(["id", "createdAt", "updatedAt", "name"])(honoBody));
    expect(sortedHeaders(effect)).toBe(sortedHeaders(hono));
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const honoRow = JSON.parse(honoBody) as { id: string; name: string };
    const effectRow = JSON.parse(effectBody) as { id: string; name: string };
    expect(honoRow.name).toBe("Bug-hono");
    expect(effectRow.name).toBe("Bug-effect");
    const persistedHono = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, honoRow.id),
    });
    const persistedEffect = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, effectRow.id),
    });
    expect(persistedHono).toMatchObject({ name: "Bug-hono", color: "#ef4444" });
    expect(persistedEffect).toMatchObject({
      name: "Bug-effect",
      color: "#ef4444",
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

  it("mount: unknown /api/label shapes fall through to the Hono face", async () => {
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

  it("get by id: missing row is the org-guard 400 on both faces", async () => {
    const member = await createOrganizationMember();
    await seedLabel(member.organization.id);
    mockAuthenticatedSession(member.user);
    // The current contract: orgAccess guards /:id BEFORE the core runs, so
    // an unresolvable label id is the org-resolution 400 on both faces (the
    // core-level empty-200 seam stays pinned in platform-parity.test.ts).
    const { honoBody, honoStatus } = await expectWireParity(
      "/api/label/no-such-label",
    );
    expect(honoStatus).toBe(400);
    expect(honoBody).toBe("Organization ID could not be determined");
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
      ["updatedAt"],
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
    // Independent seeds: the first face's delete destroys the row the
    // second face would target, so face A runs first, THEN seed B is
    // created (the org+name unique slot frees up) and deleted by face B.
    // Volatile id/createdAt/updatedAt values normalize away.
    const seedA = await seedLabel(member.organization.id, "doomed-a", "#666");
    mockAuthenticatedSession(member.user);
    const hono = await honoFace(`/api/label/${seedA.id}`, {
      method: "DELETE",
    });
    const seedB = await seedLabel(member.organization.id, "doomed-a", "#666");
    const effect = await effectFace(`/api/label/${seedB.id}`, {
      method: "DELETE",
    });
    expect(effect.status).toBe(hono.status);
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(
      normalizeBody(["id", "createdAt", "updatedAt"])(await effect.text()),
    ).toBe(normalizeBody(["id", "createdAt", "updatedAt"])(await hono.text()));
    const goneA = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, seedA.id),
    });
    const goneB = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, seedB.id),
    });
    expect(goneA).toBeUndefined();
    expect(goneB).toBeUndefined();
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
      ["updatedAt"],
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
    // Independent seeds: detaching twice would leave the second face
    // observing already-mutated state (the detach core 400s when the label
    // is no longer attached). Face A runs first, its row is then removed
    // (freeing the org+name unique slot), seed B takes the slot, face B
    // detaches it. Volatile id/createdAt/updatedAt values normalize away.
    const seedA = await seedLabel(member.organization.id, "hooked-a", "#345");
    await db
      .update(schema.labelTable)
      .set({ taskId: task.id })
      .where(eq(schema.labelTable.id, seedA.id));
    mockAuthenticatedSession(member.user);
    const hono = await honoFace(`/api/label/${seedA.id}/task`, {
      method: "DELETE",
    });
    await db
      .delete(schema.labelTable)
      .where(eq(schema.labelTable.id, seedA.id));
    const seedB = await seedLabel(member.organization.id, "hooked-a", "#345");
    await db
      .update(schema.labelTable)
      .set({ taskId: task.id })
      .where(eq(schema.labelTable.id, seedB.id));
    const effect = await effectFace(`/api/label/${seedB.id}/task`, {
      method: "DELETE",
    });
    expect(effect.status).toBe(hono.status);
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(
      normalizeBody(["id", "createdAt", "updatedAt"])(await effect.text()),
    ).toBe(normalizeBody(["id", "createdAt", "updatedAt"])(await hono.text()));
    const persistedB = await db.query.labelTable.findFirst({
      where: eq(schema.labelTable.id, seedB.id),
    });
    expect(persistedB?.taskId).toBeNull();
  });
});
