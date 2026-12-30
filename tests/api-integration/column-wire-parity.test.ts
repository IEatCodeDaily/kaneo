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
 * F2b wire contract (KFL-437, D1 evidence conversion): the Effect HttpApi
 * face of /api/column/* states every expected answer itself — explicit
 * status, body and the x-kaneo-face / content-type headers. Writes are
 * read back from the database; volatile ids and timestamps are checked by
 * type.
 */

const effectFace = (path: string, init?: RequestInit) =>
  createApp().app.request(path, init);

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

/**
 * Whole-body expectation helper: ids and timestamps are pinned by type
 * (expect.any(String)), every other field by value.
 */
const volatile = (fields: readonly string[]) =>
  Object.fromEntries(fields.map((field) => [field, expect.any(String)]));

/** A column row as the API answers it, whole. */
const columnRow = (
  expected: {
    id?: string;
    name: string;
    slug: string;
    position: number;
    icon: string | null;
    color: string | null;
    isFinal: boolean;
    statusType: string;
    showOnBoard: boolean;
  },
  boardId: string,
) => ({
  id: expected.id ?? expect.any(String),
  boardId,
  name: expected.name,
  slug: expected.slug,
  position: expected.position,
  icon: expected.icon,
  color: expected.color,
  isFinal: expected.isFinal,
  statusType: expected.statusType,
  showOnBoard: expected.showOnBoard,
  ...volatile(["createdAt", "updatedAt"]),
});

/**
 * The fixture's eight DEFAULT_PROJECT_COLUMNS as the API lists them
 * (compareStatuses order: statusType rank, then position within each type).
 */
const defaultColumnRows = (boardId: string) =>
  [
    ["Triage", "triage", 0, "triage", false, false],
    ["Planned", "planned", 0, "backlog", false, false],
    ["To Do", "to-do", 0, "unstarted", false, true],
    ["In Progress", "in-progress", 0, "started", false, true],
    ["In Review", "in-review", 1, "started", false, true],
    ["Done", "done", 0, "completed", true, true],
    ["Canceled", "canceled", 0, "canceled", true, true],
    ["Duplicate", "duplicate", 0, "duplicate", true, false],
  ].map(([name, slug, position, statusType, isFinal, showOnBoard]) =>
    columnRow(
      {
        name: name as string,
        slug: slug as string,
        position: position as number,
        icon: null,
        color: null,
        isFinal: isFinal as boolean,
        statusType: statusType as string,
        showOnBoard: showOnBoard as boolean,
      },
      boardId,
    ),
  );

describe("API integration: column wire parity (Effect HttpApi)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("get columns: happy list matches", async () => {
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
    // The fixture seeds the eight DEFAULT_PROJECT_COLUMNS; the whole
    // array is pinned in compareStatuses order (type rank, then position).
    expect(JSON.parse(effectText)).toEqual(defaultColumnRows(board.id));
  });

  it("get columns: unauthenticated is 401 Unauthorized", async () => {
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
  });

  it("create: member gets the created column", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // The board owns its slug namespace, so the same name can be created
    // freely.
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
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
    expect(row).toEqual(
      columnRow(
        {
          name: "Review",
          slug: "review",
          position: 1,
          icon: null,
          color: "#8b5cf6",
          isFinal: false,
          statusType: "unstarted",
          showOnBoard: true,
        },
        fixture.board.id,
      ),
    );
    const persisted = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, row.id),
    });
    expect(persisted).toMatchObject({
      name: "Review",
      color: "#8b5cf6",
      boardId: fixture.board.id,
    });
  });

  it("create: outsider is 403", async () => {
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
  });

  it("create: invalid body is the validation-400 JSON", async () => {
    const member = await createOrganizationMember();
    const { board } = await createBoardFixture({
      organizationId: member.organization.id,
    });
    mockAuthenticatedSession(member.user);
    const invalidBody = { name: 123, statusType: "nonsense" };
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(invalidBody),
    };
    const effect = await effectFace(`/api/column/${board.id}`, init);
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
          type: "picklist",
          input: "nonsense",
          expected:
            '("triage" | "backlog" | "unstarted" | "started" | "completed" | "canceled" | "duplicate")',
          received: '"nonsense"',
          message:
            'Invalid type: Expected ("triage" | "backlog" | "unstarted" | "started" | "completed" | "canceled" | "duplicate") but received "nonsense"',
          path: [
            {
              type: "object",
              origin: "value",
              input: invalidBody,
              key: "statusType",
              value: "nonsense",
            },
          ],
        },
      ],
      success: false,
    });
  });

  it("create: malformed JSON body is the malformed-400 text", async () => {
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
  });

  it("get columns: unknown board is the org-resolution 400", async () => {
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    const effect = await effectFace("/api/column/no-such-board");
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe("Organization ID could not be determined");
  });

  it("update: happy matches", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // A fresh board: a same-target second write would be idempotent and
    // could mask a dropped field.
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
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
    expect(row).toEqual(
      columnRow(
        {
          id: fixture.columns.todo.id,
          name: "Renamed",
          slug: "to-do",
          position: 0,
          icon: null,
          color: null,
          isFinal: false,
          statusType: "unstarted",
          showOnBoard: false,
        },
        fixture.board.id,
      ),
    );
    const persisted = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, fixture.columns.todo.id),
    });
    expect(persisted).toMatchObject({ name: "Renamed", showOnBoard: false });
  });

  it("reorder: happy matches", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // A fresh board (same rationale as update).
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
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
    // The response lists the whole board's columns in compareStatuses order:
    // within "started", in-review (position 1) now sorts ahead of
    // in-progress (position 2).
    const reordered = defaultColumnRows(fixture.board.id).map((row) =>
      row.slug === "in-progress" ? { ...row, position: 2 } : row,
    );
    const inProgressIdx = reordered.findIndex(
      (row) => row.slug === "in-progress",
    );
    const inReviewIdx = reordered.findIndex((row) => row.slug === "in-review");
    const [inReviewRow] = reordered.splice(inReviewIdx, 1);
    if (inReviewRow) {
      reordered.splice(inProgressIdx, 0, inReviewRow);
    }
    expect(JSON.parse(effectText)).toEqual(reordered);
    const inReview = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, fixture.columns.inReview.id),
    });
    const inProgress = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, fixture.columns.inProgress.id),
    });
    expect(inReview?.position).toBe(1);
    expect(inProgress?.position).toBe(2);
  });

  it("delete: happy matches", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    // A fresh board: the delete destroys the column this case created.
    const board = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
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
    expect(created.status).toBe(200);
    const fresh = (await created.json()) as { id: string };
    const effect = await effectFace(`/api/column/${fresh.id}`, {
      method: "DELETE",
    });
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    const row = JSON.parse(effectText) as ColumnRow;
    expect(row).toEqual(
      columnRow(
        {
          id: fresh.id,
          name: "Deletable",
          slug: "deletable",
          position: 1,
          icon: null,
          color: null,
          isFinal: false,
          statusType: "unstarted",
          showOnBoard: false,
        },
        board.board.id,
      ),
    );
    const gone = await db.query.columnTable.findFirst({
      where: eq(schema.columnTable.id, fresh.id),
    });
    expect(gone).toBeUndefined();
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
    expect(JSON.parse(await response.text())).toEqual(
      defaultColumnRows(board.id),
    );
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

  it("create: slug conflict is the 409 face", async () => {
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
  });

  it("delete: a column holding tasks is the 409 face", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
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
  });

  it("board privilege: view-only grant sees GET but not POST", async () => {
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
    expect(JSON.parse(effectGetText)).toEqual(defaultColumnRows(board.id));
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
  });
});
