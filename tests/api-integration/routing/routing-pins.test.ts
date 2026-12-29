import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import {
  dataTableDashboardTable,
  flagTypeTable,
  initiativeSlugTable,
  taskFlagTable,
  taskFollowerTable,
} from "../../../apps/api/src/database/schema";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { addMember, jsonInit } from "./support";

/**
 * K10: routing pins. Everything is driven through createApp() and asserted on
 * status, body and database rows only - no Hono import, no face marker.
 */

type Json = Record<string, unknown>;

const text = async (response: Response) => response.text();

describe("routing pins: misses, methods, ids, HEAD (K10)", () => {
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let board: Awaited<ReturnType<typeof createBoardFixture>>;
  let app: ReturnType<typeof createApp>["app"];

  beforeEach(async () => {
    await resetTestDatabase();
    owner = await createOrganizationMember({ role: "owner" });
    board = await createBoardFixture({ organizationId: owner.organization.id });
    mockAuthenticatedSession(owner.user);
    app = createApp().app;
  });

  it("anonymous miss under /api is 401, including the bare prefix and wrong methods", async () => {
    mockAnonymousSession();
    for (const [path, init] of [
      ["/api", undefined],
      ["/api/nope", undefined],
      ["/api/board/does-not-exist", undefined],
      [`/api/board/${board.board.id}`, jsonInit("POST", { name: "x" })],
      ["/api/label/does-not-exist", undefined],
    ] as Array<[string, RequestInit | undefined]>) {
      const response = await app.request(path, init);
      expect(response.status, path).toBe(401);
      expect(await text(response), path).toBe("Unauthorized");
    }
  });

  it("an authenticated miss is 404 text; a wrong method on a real path is 404 while the right one succeeds", async () => {
    mockAuthenticatedSession(owner.user);
    const miss = await app.request("/api/nope");
    expect(miss.status).toBe(404);
    expect(miss.headers.get("content-type")).toContain("text/plain");
    expect(await text(miss)).toBe("404 Not Found");

    for (const method of ["PATCH", "POST"]) {
      const wrong = await app.request(
        `/api/board/${board.board.id}`,
        jsonInit(method, { name: "x" }),
      );
      expect(wrong.status, method).toBe(404);
      expect(await text(wrong), method).toBe("404 Not Found");
    }
    const ok = await app.request(`/api/board/${board.board.id}`);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Json).id).toBe(board.board.id);

    // Unknown id on a real path: the lookup fails before an organization is known.
    const unknown = await app.request("/api/board/does-not-exist");
    expect(unknown.status).toBe(400);
    expect(await text(unknown)).toBe("Organization ID could not be determined");
  });

  it("a percent-encoded id is decoded, and an encoded slash stays inside the id", async () => {
    const { id } = board.board;
    const encodedId = `%${id.charCodeAt(0).toString(16)}${id.slice(1)}`;
    const encoded = await app.request(`/api/board/${encodedId}`);
    expect(encoded.status).toBe(200);
    expect(((await encoded.json()) as Json).id).toBe(id);

    await db.insert(schema.boardTable).values({
      id: "with/slash",
      name: "Slash",
      organizationId: owner.organization.id,
      slug: "slash",
    });
    const read = await app.request("/api/board/with%2Fslash");
    expect(read.status).toBe(200);
    expect(((await read.json()) as Json).id).toBe("with/slash");
    const deleted = await app.request("/api/board/with%2Fslash", {
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    const left = await db
      .select({ id: schema.boardTable.id })
      .from(schema.boardTable);
    expect(left).toEqual([{ id }]);
  });

  // Difference 3 (C1b): an id containing `;` or longer than 100 characters no
  // longer reaches the organization guard's 400; it is a routing miss, so it
  // answers 401 anonymous and 404 `404 Not Found` signed in. The row stays:
  // the suffix must still never cut the id into the real one.
  it("a board id is never cut at `;`, and an overlong one is refused", async () => {
    const { id } = board.board;
    const long = "a".repeat(101);
    const update = {
      name: "x",
      icon: "Folder",
      slug: "x",
      description: "d",
      isPublic: false,
    };
    const cases: Array<[string, RequestInit]> = [
      [`/api/board/${id};junk`, { method: "GET" }],
      [`/api/board/${id};junk`, jsonInit("PUT", update)],
      [`/api/board/${id};junk`, { method: "DELETE" }],
      [`/api/board/${long}`, jsonInit("PUT", update)],
      [`/api/board/${long}`, { method: "DELETE" }],
    ];
    for (const [path, init] of cases) {
      const response = await app.request(path, init);
      const name = `${init.method} ${path}`;
      expect.soft(response.status, name).toBe(404);
      expect.soft(await text(response), name).toBe("404 Not Found");
    }
    mockAnonymousSession();
    for (const [path, init] of cases) {
      const response = await app.request(path, init);
      const name = `anonymous ${init.method} ${path}`;
      expect.soft(response.status, name).toBe(401);
      expect.soft(await text(response), name).toBe("Unauthorized");
    }

    // The same calls work with the plain id.
    mockAuthenticatedSession(owner.user);
    const read = await app.request(`/api/board/${id}`);
    expect(read.status).toBe(200);
    expect(((await read.json()) as Json).name).toBe(board.board.name);
    const updated = await app.request(
      `/api/board/${id}`,
      jsonInit("PUT", update),
    );
    expect(updated.status).toBe(200);
    const deleted = await app.request(`/api/board/${id}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);
  });

  it("HEAD answers with GET's status and an empty body for a caller with edit rights", async () => {
    mockAuthenticatedSession(owner.user);
    const get = await app.request(`/api/board/${board.board.id}`);
    const head = await app.request(`/api/board/${board.board.id}`, {
      method: "HEAD",
    });
    expect(get.status).toBe(200);
    expect(head.status).toBe(get.status);
    expect(head.headers.get("content-type")).toBe(
      get.headers.get("content-type"),
    );
    expect(await text(head)).toBe("");
    expect(((await get.json()) as Json).id).toBe(board.board.id);
  });
});

describe("routing pins: doubly-matched URLs from census 3c (K10)", () => {
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let app: ReturnType<typeof createApp>["app"];

  beforeEach(async () => {
    await resetTestDatabase();
    owner = await createOrganizationMember({ role: "owner" });
    app = createApp().app;
  });

  const avatarUrls = [
    "/api/team/avatar/effective-members",
    "/api/organization/avatar/identity-aliases",
    "/api/organization/avatar/members",
    "/api/organization/avatar/principals",
    "/api/organization/avatar/visibility-defaults",
  ];

  it("the five avatar URLs reach the avatar lookup, anonymous or not", async () => {
    mockAnonymousSession();
    for (const url of avatarUrls) {
      const response = await app.request(url);
      expect(response.status, `anon ${url}`).toBe(404);
      expect(await text(response), `anon ${url}`).toBe("Avatar not found");
    }
    mockAuthenticatedSession(owner.user);
    for (const url of avatarUrls) {
      const response = await app.request(url);
      expect(response.status, `auth ${url}`).toBe(404);
      expect(await text(response), `auth ${url}`).toBe("Avatar not found");
    }
  });

  it("/api/ws/user reaches the user socket, not the board socket", async () => {
    mockAnonymousSession();
    const anon = await app.request("/api/ws/user");
    expect(anon.status).toBe(401);
    expect(await text(anon)).toBe("Unauthorized");

    mockAuthenticatedSession(owner.user);
    const auth = await app.request("/api/ws/user");
    expect(auth.status).toBe(426);
    expect(await text(auth)).toBe("WebSocket upgrade needs the Bun runtime");
  });
});

describe("routing pins: same-group static/param overlaps (K10)", () => {
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let board: Awaited<ReturnType<typeof createBoardFixture>>;
  let app: ReturnType<typeof createApp>["app"];
  let orgId: string;

  beforeEach(async () => {
    await resetTestDatabase();
    owner = await createOrganizationMember({ role: "owner" });
    orgId = owner.organization.id;
    board = await createBoardFixture({ organizationId: orgId });
    mockAuthenticatedSession(owner.user);
    app = createApp().app;
  });

  const seedTask = async (
    boardId: string,
    values: Partial<typeof schema.taskTable.$inferInsert> & { title: string },
  ) => {
    const [task] = await db
      .insert(schema.taskTable)
      .values({ boardId, number: 1, ...values })
      .returning();
    return task!;
  };

  it("/api/flag: POST /task/:taskId wins over POST /:id/resolve", async () => {
    const boardId = board.board.id;
    const [flagType] = await db
      .insert(flagTypeTable)
      .values({ boardId, name: "Blocked" })
      .returning();
    await seedTask(boardId, { id: "resolve", title: "Task named resolve" });
    const response = await app.request(
      "/api/flag/task/resolve",
      jsonInit("POST", {
        flagTypeId: flagType!.id,
        targetUserId: owner.user.id,
      }),
    );
    expect(response.status).toBe(200);
    const flags = await db.select().from(taskFlagTable);
    expect(flags).toHaveLength(1);
    expect(flags[0]!.taskId).toBe("resolve");

    const control = await seedTask(boardId, {
      title: "Normal task",
      number: 2,
    });
    const raised = await app.request(
      `/api/flag/task/${control.id}`,
      jsonInit("POST", {
        flagTypeId: flagType!.id,
        targetUserId: owner.user.id,
      }),
    );
    expect(raised.status).toBe(200);
    const after = await db.select().from(taskFlagTable);
    expect(after.map((flag) => flag.taskId).sort()).toEqual(
      [control.id, "resolve"].sort(),
    );
  });

  it("/api/invitation: GET /pending wins over GET /:id", async () => {
    const [invitation] = await db
      .insert(schema.invitationTable)
      .values({
        organizationId: orgId,
        email: owner.user.email,
        role: "member",
        expiresAt: new Date(Date.now() + 86_400_000),
        inviterId: owner.user.id,
      })
      .returning();
    const pending = await app.request("/api/invitation/pending");
    expect(pending.status).toBe(200);
    const list = (await pending.json()) as Array<{ id: string }>;
    expect(list.map((item) => item.id)).toContain(invitation!.id);

    const detail = await app.request(`/api/invitation/${invitation!.id}`);
    expect(detail.status).toBe(200);
    expect(((await detail.json()) as Json).valid).toBe(true);
  });

  it("/api/task: every static GET route wins over its :id neighbour", async () => {
    const boardId = board.board.id;
    const seed = await seedTask(boardId, {
      title: "Seed task",
      userId: owner.user.id,
    });

    const candidates = await app.request(
      `/api/task/parent-candidates/repo-links?organizationId=${orgId}`,
    );
    expect(candidates.status).toBe(403);
    expect(await text(candidates)).toBe(
      "You don't have access to this organization",
    );
    const candidatesControl = await app.request(
      `/api/task/parent-candidates/${orgId}`,
    );
    expect(candidatesControl.status).toBe(200);
    const candidateIds = (
      (await candidatesControl.json()) as Array<{ id: string }>
    ).map((item) => item.id);
    expect(candidateIds).toContain(seed.id);

    const mine = await app.request("/api/task/my-tasks");
    expect(mine.status).toBe(200);
    const mineIds = ((await mine.json()) as Array<{ id: string }>).map(
      (item) => item.id,
    );
    expect(mineIds).toContain(seed.id);

    const [repoBoard] = await db
      .insert(schema.boardTable)
      .values({
        id: "repo-links",
        name: "Repo links board",
        organizationId: orgId,
        slug: "repo-links-board",
      })
      .returning();
    await seedTask(repoBoard!.id, { title: "RL task" });

    const tasks = await app.request("/api/task/tasks/repo-links");
    expect(tasks.status).toBe(200);
    expect(((await tasks.json()) as { data: { id: string } }).data.id).toBe(
      "repo-links",
    );
    const tasksControl = await app.request(`/api/task/tasks/${boardId}`);
    expect(tasksControl.status).toBe(200);
    expect(
      ((await tasksControl.json()) as { data: { id: string } }).data.id,
    ).toBe(boardId);

    const exported = await app.request("/api/task/export/repo-links");
    expect(exported.status).toBe(200);
    const exportBody = (await exported.json()) as {
      board: { slug: string };
      tasks: Array<{ title: string }>;
    };
    expect(exportBody.board.slug).toBe("repo-links-board");
    expect(exportBody.tasks.map((task) => task.title)).toContain("RL task");
    const exportControl = await app.request(`/api/task/export/${boardId}`);
    expect(exportControl.status).toBe(200);
    expect(
      ((await exportControl.json()) as { board: { slug: string } }).board.slug,
    ).toBe(board.board.slug);

    await seedTask(boardId, { id: "repo-links", title: "Followed", number: 3 });
    await db.insert(taskFollowerTable).values({
      taskId: "repo-links",
      userId: owner.user.id,
    });
    const following = await app.request("/api/task/following/repo-links");
    expect(following.status).toBe(200);
    expect(((await following.json()) as Json).following).toBe(true);
    const followingControl = await app.request(
      `/api/task/following/${seed.id}`,
    );
    expect(followingControl.status).toBe(200);
    expect(((await followingControl.json()) as Json).following).toBe(false);
  });

  it("/api/data-table: dashboards and rows-for-ticket win over the :tableId neighbours", async () => {
    await db
      .update(schema.organizationTable)
      .set({ tablesEnabled: true, dashboardsEnabled: true })
      .where(eq(schema.organizationTable.id, orgId));
    for (const id of [
      "views",
      "activity",
      "history-export",
      "form",
      "normal",
    ]) {
      await db
        .insert(dataTableDashboardTable)
        .values({ id, organizationId: orgId, name: id, slug: id });
    }
    const root = `/api/data-table/organization/${orgId}`;

    const list = await app.request(`${root}/dashboards`);
    expect(list.status).toBe(200);
    const ids = ((await list.json()) as Array<{ id: string }>).map((d) => d.id);
    expect(ids.sort()).toEqual(
      ["views", "activity", "history-export", "form", "normal"].sort(),
    );

    for (const id of ["views", "activity", "history-export"]) {
      const response = await app.request(`${root}/dashboards/${id}`);
      expect(response.status, id).toBe(200);
      expect(((await response.json()) as Json).id).toBe(id);
    }

    const renamed = await app.request(
      `${root}/dashboards/form`,
      jsonInit("PUT", { name: "Renamed" }),
    );
    expect(renamed.status).toBe(200);
    const [renamedRow] = await db
      .select()
      .from(dataTableDashboardTable)
      .where(eq(dataTableDashboardTable.id, "form"));
    expect(renamedRow!.name).toBe("Renamed");

    const removed = await app.request(`${root}/dashboards/form`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    expect(
      await db
        .select()
        .from(dataTableDashboardTable)
        .where(eq(dataTableDashboardTable.id, "form")),
    ).toHaveLength(0);

    // Controls: the :dashboardId route itself.
    const normal = await app.request(`${root}/dashboards/normal`);
    expect(normal.status).toBe(200);
    expect(((await normal.json()) as Json).id).toBe("normal");
    const normalRenamed = await app.request(
      `${root}/dashboards/normal`,
      jsonInit("PUT", { name: "Normal 2" }),
    );
    expect(normalRenamed.status).toBe(200);
    const normalDeleted = await app.request(`${root}/dashboards/normal`, {
      method: "DELETE",
    });
    expect(normalDeleted.status).toBe(200);

    const task = await seedTask(board.board.id, { title: "Linked task" });
    const rows = await app.request(`${root}/rows-for-ticket?taskId=${task.id}`);
    expect(rows.status).toBe(200);
    const [orgRow] = await db
      .select({ slug: schema.organizationTable.slug })
      .from(schema.organizationTable)
      .where(eq(schema.organizationTable.id, orgId));
    expect(await rows.json()).toEqual({
      organizationSlug: orgRow!.slug,
      tables: [],
    });
    // Missing taskId is the static route's own 400, not the :tableId 404.
    const noTask = await app.request(`${root}/rows-for-ticket`);
    expect(noTask.status).toBe(400);
  });

  it("/api/project: GET /sidebar and GET /resolve win over GET /:id", async () => {
    const [project] = await db
      .insert(schema.projectTable)
      .values({
        organizationId: orgId,
        slug: "demo",
        name: "Demo",
        summary: "S",
        status: "planned",
        leadUserId: owner.user.id,
        createdBy: owner.user.id,
      })
      .returning();

    const sidebar = await app.request(
      `/api/project/sidebar?organizationId=${orgId}`,
    );
    expect(sidebar.status).toBe(200);
    const sidebarIds = ((await sidebar.json()) as Array<{ id: string }>).map(
      (p) => p.id,
    );
    expect(sidebarIds).toContain(project!.id);

    const resolved = await app.request(
      `/api/project/resolve?organizationId=${orgId}&slug=demo`,
    );
    expect(resolved.status).toBe(200);
    expect(((await resolved.json()) as Json).id).toBe(project!.id);

    const control = await app.request(`/api/project/${project!.id}`);
    expect(control.status).toBe(200);
    expect(((await control.json()) as Json).id).toBe(project!.id);
  });

  it("/api/initiative: GET /digest and GET /resolve/:slug win over GET /:id neighbours", async () => {
    const created = await app.request(
      "/api/initiative",
      jsonInit("POST", {
        organizationId: orgId,
        name: "Init",
        objective: "O",
        successCriteria: "SC",
        ownerId: owner.user.id,
        slug: "demo",
        targetDate: "2026-12-31",
      }),
    );
    expect(created.status).toBe(200);
    const initiative = (await created.json()) as { id: string };
    await db.insert(initiativeSlugTable).values({
      organizationId: orgId,
      initiativeId: initiative.id,
      slug: "eligible-projects",
    });

    const digest = await app.request(
      `/api/initiative/digest?organizationId=${orgId}`,
    );
    expect(digest.status).toBe(200);
    const digestBody = (await digest.json()) as Json;
    expect(digestBody).toHaveProperty("attention");
    expect(digestBody).toHaveProperty("updates");

    const resolved = await app.request(
      `/api/initiative/resolve/eligible-projects?organizationId=${orgId}`,
    );
    expect(resolved.status).toBe(200);
    expect(((await resolved.json()) as Json).id).toBe(initiative.id);

    const control = await app.request(
      `/api/initiative/${initiative.id}?organizationId=${orgId}`,
    );
    expect(control.status).toBe(200);
    expect(((await control.json()) as Json).id).toBe(initiative.id);
  });

  it("/api/notification: DELETE /clear-all wins over DELETE /:id and clears only the caller's rows", async () => {
    const other = await addMember(orgId, "member");
    await db.insert(schema.notificationTable).values([
      { userId: owner.user.id, title: "mine1", type: "info" },
      { userId: owner.user.id, title: "mine2", type: "info" },
      { userId: other.user.id, title: "theirs", type: "info" },
    ]);
    const cleared = await app.request("/api/notification/clear-all", {
      method: "DELETE",
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ success: true });
    const remaining = await db
      .select({ title: schema.notificationTable.title })
      .from(schema.notificationTable);
    expect(remaining.map((row) => row.title)).toEqual(["theirs"]);

    const [own] = await db
      .insert(schema.notificationTable)
      .values({ userId: owner.user.id, title: "mine3", type: "info" })
      .returning();
    const deleted = await app.request(`/api/notification/${own!.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ success: true });
    const afterDelete = await db
      .select({ title: schema.notificationTable.title })
      .from(schema.notificationTable);
    expect(afterDelete.map((row) => row.title)).toEqual(["theirs"]);
  });
});
