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
 * F2b wire contract (KFL-437, D1 evidence conversion): the Effect HttpApi
 * face of /api/column/* states every expected answer itself — explicit
 * status, body and the x-kaneo-face / content-type headers. Writes are
 * read back from the database; volatile ids and timestamps are checked by
 * type. While Hono still exists, each case also proves the written values
 * are what the legacy Hono face answers (honoProof); that proof block goes
 * with Hono in D1's removal commit.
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

type ColumnRow = {
  id: string;
  boardId: string;
  name: string;
  slug: string;
  position: number;
  statusType: string;
  showOnBoard: boolean;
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
    const effect = await effectFace(`/api/column/${board.id}`);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const columns = JSON.parse(effectText) as ColumnRow[];
    // The fixture seeds the eight DEFAULT_PROJECT_COLUMNS.
    expect(columns.length).toBe(8);
    expect(columns.map((column) => column.name).sort()).toEqual(
      [
        "Canceled",
        "Done",
        "Duplicate",
        "In Progress",
        "In Review",
        "Planned",
        "To Do",
        "Triage",
      ].sort(),
    );
    for (const column of columns) {
      expect(column.boardId).toBe(board.id);
      expectVolatileFields(column, ["id", "createdAt", "updatedAt"]);
    }
    await honoProof(`/api/column/${board.id}`, undefined, effect, effectText);
  });

  it("get columns: unauthenticated is 401 Unauthorized on both faces", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAnonymousSession();
    const effect = await effectFace(`/api/column/${board.id}`);
    const effectText = await effect.text();
    expect(effect.status).toBe(401);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Unauthorized");
    await honoProof(`/api/column/${board.id}`, undefined, effect, effectText);
  });

  it("create: member gets the created column on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // Independent boards: slug uniqueness is per board, so both faces can
    // create the same-named column without one masking the other.
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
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
    const effect = await effectFace(`/api/column/${fixture.board.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    const row = JSON.parse(effectText) as ColumnRow;
    expect(row).toMatchObject({
      boardId: fixture.board.id,
      name: "Review",
      slug: "review",
      color: "#8b5cf6",
      statusType: "unstarted",
      showOnBoard: true,
    });
    expectVolatileFields(row, ["id", "createdAt", "updatedAt"]);
    const persisted = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, row.id),
    });
    expect(persisted).toMatchObject({
      name: "Review",
      color: "#8b5cf6",
      boardId: fixture.board.id,
    });
    await honoProof(
      `/api/column/${proofFixture.board.id}`,
      init,
      effect,
      effectText,
      ["id", "boardId", "createdAt", "updatedAt"],
    );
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
    const effect = await effectFace(`/api/column/${board.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(403);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("You don't have access to this organization");
    await honoProof(`/api/column/${board.id}`, init, effect, effectText);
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
    const effect = await effectFace(`/api/column/${board.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toMatchObject({ success: false });
    await honoProof(`/api/column/${board.id}`, init, effect, effectText);
  });

  it("create: malformed JSON body is the malformed-400 text on both faces", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAuthenticatedSession(member.user);
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    };
    const effect = await effectFace(`/api/column/${board.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Malformed JSON in request body");
    await honoProof(`/api/column/${board.id}`, init, effect, effectText);
  });

  it("get columns: unknown board is the org-resolution 400 on both faces", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const effect = await effectFace("/api/column/no-such-board");
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Organization ID could not be determined");
    await honoProof("/api/column/no-such-board", undefined, effect, effectText);
  });

  it("update: happy matches on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // Independent boards per face: a same-target second write would be
    // idempotent and could mask a dropped field.
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
    });
    mockAuthenticatedSession(member.user);
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Renamed", showOnBoard: false }),
    };
    const effect = await effectFace(
      `/api/column/${fixture.columns.todo.id}`,
      init,
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const row = JSON.parse(effectText) as ColumnRow;
    expect(row).toMatchObject({
      id: fixture.columns.todo.id,
      boardId: fixture.board.id,
      name: "Renamed",
      showOnBoard: false,
    });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
    const persisted = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, fixture.columns.todo.id),
    });
    expect(persisted).toMatchObject({ name: "Renamed", showOnBoard: false });
    await honoProof(
      `/api/column/${proofFixture.columns.todo.id}`,
      init,
      effect,
      effectText,
      ["id", "boardId", "createdAt", "updatedAt"],
    );
  });

  it("reorder: happy matches on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // Independent boards per face (same rationale as update).
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
    });
    mockAuthenticatedSession(member.user);
    const payload = (f: Awaited<ReturnType<typeof createBoardFixture>>) => ({
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        columns: [
          { id: f.columns.inReview.id, position: 1 },
          { id: f.columns.inProgress.id, position: 2 },
        ],
      }),
    });
    const effect = await effectFace(
      `/api/column/reorder/${fixture.board.id}`,
      payload(fixture),
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    // The response lists the whole board's columns.
    const rows = JSON.parse(effectText) as ColumnRow[];
    expect(rows.length).toBe(8);
    for (const row of rows) {
      expectVolatileFields(row, ["id", "createdAt", "updatedAt"]);
    }
    const inReview = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, fixture.columns.inReview.id),
    });
    expect(inReview?.position).toBe(1);
    await honoProof(
      `/api/column/reorder/${proofFixture.board.id}`,
      payload(proofFixture),
      effect,
      effectText,
      ["id", "boardId", "createdAt", "updatedAt"],
    );
  });

  it("delete: happy matches on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // Independent boards per face: the first face's delete destroys the
    // column the second face would target.
    const board = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofBoard = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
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
    const created = await effectFace(
      `/api/column/${board.board.id}`,
      freshInit,
    );
    const proofCreated = await effectFace(
      `/api/column/${proofBoard.board.id}`,
      freshInit,
    );
    expect(created.status).toBe(200);
    expect(proofCreated.status).toBe(200);
    const fresh = (await created.json()) as { id: string };
    const proofFresh = (await proofCreated.json()) as { id: string };
    const effect = await effectFace(`/api/column/${fresh.id}`, {
      method: "DELETE",
    });
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const row = JSON.parse(effectText) as ColumnRow;
    expect(row).toMatchObject({
      id: fresh.id,
      boardId: board.board.id,
      name: "Deletable",
    });
    expectVolatileFields(row, ["createdAt", "updatedAt"]);
    const gone = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, fresh.id),
    });
    expect(gone).toBeUndefined();
    await honoProof(
      `/api/column/${proofFresh.id}`,
      { method: "DELETE" },
      effect,
      effectText,
      ["id", "boardId", "createdAt", "updatedAt"],
    );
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

  it("mount: unknown /api/column shapes are the 404 miss face", async () => {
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
    expect(await response.text()).toBe("404 Not Found");
    expect(response.headers.get("content-type")).toBe(
      "text/plain; charset=UTF-8",
    );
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
    // face the Effect face must render.
    const seeded = await effectFace(`/api/column/${board.id}`, init);
    expect(seeded.status).toBe(200);
    const effect = await effectFace(`/api/column/${board.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(409);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe(
      'A status with slug "review" already exists in this board',
    );
    await honoProof(`/api/column/${board.id}`, init, effect, effectText);
  });

  it("delete: a column holding tasks is the same 409 face on both sides", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board H",
    });
    const seedTask = async (
      f: Awaited<ReturnType<typeof createBoardFixture>>,
    ) => {
      const insertedTasks = await db
        .insert(schema.taskTable)
        .values({
          boardId: f.board.id,
          columnId: f.columns.todo.id,
          userId: member.user.id,
          title: "Blocker",
          number: 1,
          position: 0,
        })
        .returning();
      const task = insertedTasks[0];
      if (!task) throw new Error("task insert failed");
    };
    await seedTask(fixture);
    await seedTask(proofFixture);
    mockAuthenticatedSession(member.user);
    const effect = await effectFace(`/api/column/${fixture.columns.todo.id}`, {
      method: "DELETE",
    });
    const effectText = await effect.text();
    expect(effect.status).toBe(409);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    // The fixture's "To Do" is the board's only unstarted status, so the
    // only-status guard answers before the has-tickets guard.
    expect(effectText).toBe(
      '"To Do" is the board\'s only unstarted status. Add another unstarted status first.',
    );
    await honoProof(
      `/api/column/${proofFixture.columns.todo.id}`,
      { method: "DELETE" },
      effect,
      effectText,
    );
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
    // GET requires "view": the grant satisfies it.
    const effectGet = await effectFace(`/api/column/${board.id}`);
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    const rows = JSON.parse(effectGetText) as ColumnRow[];
    expect(rows.length).toBe(8);
    await honoProof(
      `/api/column/${board.id}`,
      undefined,
      effectGet,
      effectGetText,
    );
    // POST requires "edit": view-only is the 404 "Board not found" face
    // (the c.req.method branch the F2a round-2 fix repaired; pinned
    // end-to-end).
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Blocked",
        statusType: "unstarted",
      }),
    };
    const effect = await effectFace(`/api/column/${board.id}`, init);
    const effectText = await effect.text();
    expect(effect.status).toBe(404);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Board not found");
    await honoProof(`/api/column/${board.id}`, init, effect, effectText);
  });
});
