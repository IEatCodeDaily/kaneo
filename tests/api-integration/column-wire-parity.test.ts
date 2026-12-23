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
 * F2b wire parity (KFL-437): the Effect HttpApi face of /api/column/* must
 * answer identically to the Hono face it shadows — same status, same body
 * bytes (volatile values normalized), same headers — on every face of the
 * contract. BOTH faces are driven through the REAL app chain
 * (createApp().app.request): the effect app carries the dual-serve
 * dispatch middleware; the hono app ({effectWireFaces:false}) serves the
 * Hono routes only. Every effect response must carry x-kaneo-face.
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
      out = out.replace(
        new RegExp(`"${field}":[^,\\}]*`, "g"),
        `"${field}":"V"`,
      );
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

describe("API integration: column wire parity (Hono vs Effect HttpApi)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("get columns: happy list matches on both faces", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAuthenticatedSession(member.user);
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/column/${board.id}`,
      undefined,
      ["id", "createdAt", "updatedAt"],
    );
    expect(honoStatus).toBe(200);
    const columns = JSON.parse(honoBody) as unknown[];
    expect(columns.length).toBeGreaterThan(0);
  });

  it("get columns: unauthenticated is 401 Unauthorized on both faces", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAnonymousSession();
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/column/${board.id}`,
    );
    expect(honoStatus).toBe(401);
    expect(honoBody).toBe("Unauthorized");
  });

  it("create: member gets the created column on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // Independent boards: slug uniqueness is per board, so both faces can
    // create the same-named column without one masking the other.
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Review",
        color: "#8b5cf6",
        statusType: "unstarted",
        showOnBoard: true,
      }),
    };
    const hono = await honoFace(`/api/column/${fixtureA.board.id}`, init);
    const effect = await effectFace(`/api/column/${fixtureB.board.id}`, init);
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const volatile = ["id", "boardId", "createdAt", "updatedAt"];
    const honoText = await hono.text();
    expect(normalizeBody(volatile)(await effect.text())).toBe(
      normalizeBody(volatile)(honoText),
    );
    const row = JSON.parse(honoText) as { id: string };
    const persisted = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, row.id),
    });
    expect(persisted).toMatchObject({ name: "Review", color: "#8b5cf6" });
  });

  it("create: outsider is 403 on both faces", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const insertedOutsiders = await db
      .insert(schema.userTable)
      .values({
        id: "user-colwire-outsider",
        email: "user-colwire-outsider@example.com",
        emailVerified: true,
        name: "Column Wire Outsider",
      })
      .returning();
    const outsider = insertedOutsiders[0];
    if (!outsider) throw new Error("outsider insert failed");
    mockAuthenticatedSession(outsider);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Blocked" }),
    };
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/column/${board.id}`,
      init,
    );
    expect(honoStatus).toBe(403);
    expect(honoBody).toBe("You don't have access to this organization");
  });

  it("create: invalid body is the validation-400 JSON on both faces", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: 123, statusType: "nonsense" }),
    };
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/column/${board.id}`,
      init,
    );
    expect(honoStatus).toBe(400);
    expect(JSON.parse(honoBody)).toMatchObject({ success: false });
  });

  it("create: malformed JSON body matches on both faces", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAuthenticatedSession(member.user);
    const { honoStatus } = await expectWireParity(`/api/column/${board.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    expect(honoStatus).toBe(400);
  });

  it("get columns: unknown board is the org-resolution 400 on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const { honoBody, honoStatus } = await expectWireParity(
      "/api/column/no-such-board",
    );
    expect(honoStatus).toBe(400);
    expect(honoBody).toBe("Organization ID could not be determined");
  });

  it("update: happy matches on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // Independent boards per face: a same-target second write would be
    // idempotent and could mask a dropped field.
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    mockAuthenticatedSession(member.user);
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Renamed", showOnBoard: false }),
    };
    const hono = await honoFace(
      `/api/column/${fixtureA.columns.todo.id}`,
      init,
    );
    const effect = await effectFace(
      `/api/column/${fixtureB.columns.todo.id}`,
      init,
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const volatile = ["id", "boardId", "createdAt", "updatedAt"];
    const honoText = await hono.text();
    expect(normalizeBody(volatile)(await effect.text())).toBe(
      normalizeBody(volatile)(honoText),
    );
    expect(JSON.parse(honoText)).toMatchObject({
      name: "Renamed",
      showOnBoard: false,
    });
  });

  it("reorder: happy matches on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // Independent boards per face (same rationale as update).
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    mockAuthenticatedSession(member.user);
    const payload = (f: ReturnType<typeof createBoardFixture>) => ({
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        columns: [
          { id: f.columns.inReview.id, position: 1 },
          { id: f.columns.inProgress.id, position: 2 },
        ],
      }),
    });
    const hono = await honoFace(
      `/api/column/reorder/${fixtureA.board.id}`,
      payload(fixtureA),
    );
    const effect = await effectFace(
      `/api/column/reorder/${fixtureB.board.id}`,
      payload(fixtureB),
    );
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    // The response lists the whole board - normalize everything volatile.
    const volatile = ["id", "boardId", "createdAt", "updatedAt"];
    expect(normalizeBody(volatile)(await effect.text())).toBe(
      normalizeBody(volatile)(await hono.text()),
    );
    const inReview = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, fixtureA.columns.inReview.id),
    });
    expect(inReview?.position).toBe(1);
  });

  it("delete: happy matches on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // Independent boards per face: the first face's delete destroys the
    // column the second face would target, so each face deletes its own
    // board's column and the volatile id/createdAt/updatedAt values are
    // normalized away.
    const boardA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const boardB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    mockAuthenticatedSession(member.user);
    const freshInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Deletable",
        statusType: "unstarted",
        showOnBoard: false,
      }),
    };
    const createdA = await honoFace(
      `/api/column/${boardA.board.id}`,
      freshInit,
    );
    const createdB = await honoFace(
      `/api/column/${boardB.board.id}`,
      freshInit,
    );
    expect(createdA.status).toBe(200);
    expect(createdB.status).toBe(200);
    const freshA = (await createdA.json()) as { id: string };
    const freshB = (await createdB.json()) as { id: string };
    const hono = await honoFace(`/api/column/${freshA.id}`, {
      method: "DELETE",
    });
    const effect = await effectFace(`/api/column/${freshB.id}`, {
      method: "DELETE",
    });
    expect(effect.status).toBe(hono.status);
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(
      normalizeBody(["id", "boardId", "createdAt", "updatedAt"])(
        await effect.text(),
      ),
    ).toBe(
      normalizeBody(["id", "boardId", "createdAt", "updatedAt"])(
        await hono.text(),
      ),
    );
    const goneA = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, freshA.id),
    });
    const goneB = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, freshB.id),
    });
    expect(goneA).toBeUndefined();
    expect(goneB).toBeUndefined();
  });

  it("mount: declared column routes are served by the Effect face", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAuthenticatedSession(member.user);
    const app = createApp().app;
    const response = await app.request(`/api/column/${board.id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-kaneo-face")).toBe("effect");
  });

  it("mount: unknown /api/column shapes fall through to the Hono face", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const app = createApp().app;
    const response = await app.request("/api/column/x/y", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x" }),
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("x-kaneo-face")).toBeNull();
  });

  it("create: slug conflict is the same 409 face on both sides", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Review",
        statusType: "unstarted",
        showOnBoard: true,
      }),
    };
    // Seed the slug once; the SECOND create on the same board is the 409
    // face both faces must render identically.
    const seeded = await honoFace(`/api/column/${board.id}`, init);
    expect(seeded.status).toBe(200);
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/column/${board.id}`,
      init,
    );
    expect(honoStatus).toBe(409);
    expect(honoBody).toContain("already exists");
  });

  it("delete: a column holding tasks is the same 409 face on both sides", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board B",
    });
    const seedTask = async (
      fixture: Awaited<ReturnType<typeof createBoardFixture>>,
    ) => {
      const insertedTasks = await db
        .insert(schema.taskTable)
        .values({
          boardId: fixture.board.id,
          columnId: fixture.columns.todo.id,
          userId: member.user.id,
          title: "Blocker",
          number: 1,
          position: 0,
        })
        .returning();
      const task = insertedTasks[0];
      if (!task) throw new Error("task insert failed");
    };
    await seedTask(fixtureA);
    await seedTask(fixtureB);
    mockAuthenticatedSession(member.user);
    const hono = await honoFace(`/api/column/${fixtureA.columns.todo.id}`, {
      method: "DELETE",
    });
    const effect = await effectFace(`/api/column/${fixtureB.columns.todo.id}`, {
      method: "DELETE",
    });
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(409);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(await effect.text()).toBe(await hono.text());
  });

  it("board privilege: view-only grant sees GET but not POST, identically on both faces", async () => {
    const member = await createOrganizationMember(); // role "member": no org-wide board access
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    const insertedGrants = await db
      .insert(schema.resourceGrantTable)
      .values({
        organizationId: member.organization.id,
        resourceType: "board",
        resourceId: board.id,
        userId: member.user.id,
        privilege: "view",
      })
      .returning();
    const grant = insertedGrants[0];
    if (!grant) throw new Error("grant insert failed");
    mockAuthenticatedSession(member.user);
    // GET requires "view": the grant satisfies it on both faces.
    await expectWireParity(`/api/column/${board.id}`, undefined, [
      "id",
      "boardId",
      "createdAt",
      "updatedAt",
    ]);
    // POST requires "edit": view-only is the 404 "Board not found" face on
    // both faces (this is the c.req.method branch the F2a round-2 fix
    // repaired; now pinned end-to-end).
    const { honoBody, honoStatus } = await expectWireParity(
      `/api/column/${board.id}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Blocked",
          statusType: "unstarted",
        }),
      },
    );
    expect(honoStatus).toBe(404);
    expect(honoBody).toBe("Board not found");
  });
});
