import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { WSContext } from "hono/ws";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { seedDefaultOrganizationRoles } from "../../apps/api/src/utils/seed-default-organization-roles";
import { addUserConnection, removeUserConnection } from "../../apps/api/src/ws";
import { registerProjectSyncBroadcast } from "../../apps/api/src/ws/project-sync-broadcast";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "./helpers/fixtures";

describe("Initiatives and Work Digest", () => {
  beforeAll(registerProjectSyncBroadcast);
  beforeEach(resetTestDatabase);

  it("notifies Work after a resource visibility change", async () => {
    const owner = await createOrganizationMember({ role: "owner" });
    const organizationId = owner.organization.id;
    const { board } = await createBoardFixture({ organizationId });
    mockAuthenticatedSession(owner.user);
    const { app } = createApp();
    const events: string[] = [];
    await subscribeToEvent<{ organizationId: string }>(
      "resource-access.changed",
      async (event) => {
        events.push(event.organizationId);
      },
    );
    const response = await app.request(
      `/api/resource-grant/${organizationId}/board/${board.id}/org-privilege`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orgPrivilege: "none" }),
      },
    );
    expect(response.status).toBe(200);
    expect(events).toEqual([organizationId]);
  });

  it("notifies Work after a team is moved out of its parent", async () => {
    const { organization, user } = await createOrganizationMember({
      role: "owner",
    });
    const organizationId = organization.id;
    const parentTeamId = randomUUID();
    const teamId = randomUUID();
    await db.insert(schema.teamTable).values({
      id: parentTeamId,
      name: "Parent",
      organizationId,
      createdAt: new Date(),
    });
    await db.insert(schema.teamTable).values({
      id: teamId,
      name: "Child",
      organizationId,
      parentTeamId,
      createdAt: new Date(),
    });
    mockAuthenticatedSession(user);
    const { app } = createApp();
    const events: string[] = [];
    await subscribeToEvent<{ organizationId: string }>(
      "resource-access.changed",
      async (event) => {
        events.push(event.organizationId);
      },
    );
    const response = await app.request(`/api/team/${teamId}/parent`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organizationId, parentTeamId: null }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: teamId, parentTeamId: null });
    expect(events).toEqual([organizationId]);
  });

  it.each(["update-member-role", "remove-member"])(
    "refreshes Work for the affected user after %s",
    async (action) => {
      const { app } = createApp();
      const { organization, user } = await createOrganizationMember();
      const ownerResponse = await app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "work-owner@example.com",
          password: "integration-fixture-only",
          name: "Work owner",
        }),
      });
      expect(ownerResponse.status).toBe(200);
      const { user: owner } = await ownerResponse.json();
      await db.insert(schema.organizationMemberTable).values({
        organizationId: organization.id,
        userId: owner.id,
        role: "owner",
        joinedAt: new Date(),
      });
      await seedDefaultOrganizationRoles();
      const [member] = await db
        .select({ id: schema.organizationMemberTable.id })
        .from(schema.organizationMemberTable)
        .where(eq(schema.organizationMemberTable.userId, user.id));
      const send = vi.fn();
      const connection = addUserConnection(
        user.id,
        new WSContext({ send, close: () => {}, readyState: 1 }),
      );
      try {
        const response = await app.request(`/api/auth/organization/${action}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: ownerResponse.headers
              .getSetCookie()
              .map((value) => value.split(";")[0])
              .join("; "),
          },
          body: JSON.stringify({
            organizationId: organization.id,
            ...(action === "remove-member"
              ? { memberIdOrEmail: member.id }
              : { memberId: member.id, role: "viewer" }),
          }),
        });
        expect(response.status, await response.text()).toBe(200);
        await vi.waitFor(() => {
          expect(send.mock.calls.map(([message]) => message)).toEqual([
            JSON.stringify({
              type: "WORK_ACCESS_CHANGED",
              organizationId: organization.id,
            }),
          ]);
        });
      } finally {
        removeUserConnection(user.id, connection);
      }
    },
  );

  it("requires a write scope on Initiative mutations", async () => {
    const { organization, user } = await createOrganizationMember({
      role: "owner",
    });
    const [initiative] = await db
      .insert(schema.initiativeTable)
      .values({
        organizationId: organization.id,
        name: "Original",
        slug: "original",
        objective: "Improve onboarding",
        successCriteria: "Reduce setup time",
        ownerId: user.id,
        createdBy: user.id,
      })
      .returning();
    const key = randomUUID();
    const [credential] = await db
      .insert(schema.apikeyTable)
      .values({
        key: createHash("sha256").update(key).digest("base64url"),
        referenceId: user.id,
        permissions: JSON.stringify({ project: ["read"] }),
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    const { app } = createApp();
    const path = `/api/initiative/${initiative.id}`;
    const request = (method: string, suffix = "", body?: unknown) =>
      app.request(`${path}${suffix}?organizationId=${organization.id}`, {
        method,
        headers: { "content-type": "application/json", "x-api-key": key },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    expect((await request("GET")).status).toBe(200);
    for (const [method, suffix, body] of [
      ["PATCH", "", { name: "Updated" }],
      ["PUT", "/projects", { projectId: "not-a-project" }],
      ["DELETE", "/projects/not-a-project", undefined],
      ["POST", "/updates", { content: "Update", health: "on-track" }],
      [
        "POST",
        "/resources",
        {
          resourceType: "board",
          resourceId: "not-a-board",
          relationship: "context",
        },
      ],
      ["DELETE", "/resources/not-a-link", undefined],
    ] as const) {
      const response = await request(method, suffix, body);
      expect(response.status, `${method} ${suffix}`).toBe(403);
      expect(await response.text()).toBe("Insufficient API key scope");
    }
    expect(await (await request("GET")).json()).toMatchObject({
      name: "Original",
    });
    await db
      .update(schema.apikeyTable)
      .set({ permissions: JSON.stringify({ project: ["update"] }) })
      .where(eq(schema.apikeyTable.id, credential.id));
    expect((await request("PATCH", "", { name: "Updated" })).status).toBe(200);
    const picker = await request("GET", "/eligible-projects");
    expect(picker.status).toBe(403);
    expect(await picker.text()).toBe("Insufficient API key scope");
    await db
      .update(schema.apikeyTable)
      .set({ permissions: JSON.stringify({ project: ["read", "update"] }) })
      .where(eq(schema.apikeyTable.id, credential.id));
    expect((await request("GET", "/eligible-projects")).status).toBe(200);
  });

  it.each(["repo", "table"] as const)(
    "hides disabled %s links without deleting them",
    async (kind) => {
      const { organization, user } = await createOrganizationMember({
        role: "owner",
      });
      const organizationId = organization.id;
      const flag = kind === "repo" ? "reposEnabled" : "tablesEnabled";
      const setEnabled = (enabled: boolean) =>
        db
          .update(schema.organizationTable)
          .set({ [flag]: enabled })
          .where(eq(schema.organizationTable.id, organizationId));
      await setEnabled(true);
      const [initiative] = await db
        .insert(schema.initiativeTable)
        .values({
          organizationId,
          ownerId: user.id,
          createdBy: user.id,
          name: "Onboarding",
          slug: "onboarding",
          objective: "Improve onboarding",
          successCriteria: "Reduce setup time",
        })
        .returning();
      const [resource] =
        kind === "repo"
          ? await db
              .insert(schema.repoTable)
              .values({
                organizationId,
                name: "Context",
                slug: "context",
                provider: "github",
                owner: "fixture",
                url: "https://github.com/fixture/context",
              })
              .returning()
          : await db
              .insert(schema.dataTableTable)
              .values({ organizationId, name: "Context", slug: "context" })
              .returning();
      mockAuthenticatedSession(user);
      const { app } = createApp();
      const path = `/api/initiative/${initiative.id}`;
      const query = `?organizationId=${organizationId}`;
      const link = () =>
        app.request(`${path}/resources${query}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resourceType: kind,
            resourceId: resource.id,
            relationship: "context",
            note: "Retained note",
          }),
        });
      const detail = async () => {
        const response = await app.request(`${path}${query}`);
        expect(response.status).toBe(200);
        return response.json();
      };
      expect((await link()).status).toBe(200);
      await setEnabled(false);
      expect(await detail()).toMatchObject({ resources: [] });
      expect((await link()).status).toBe(404);
      await setEnabled(true);
      expect(await detail()).toMatchObject({
        resources: [{ resourceId: resource.id, note: "Retained note" }],
      });
    },
  );

  it("keeps strategic health, delivery scope, and resource visibility separate", async () => {
    const owner = await createOrganizationMember({ role: "owner" });
    const organizationId = owner.organization.id;
    await db
      .update(schema.organizationTable)
      .set({ defaultResourcePrivilege: "view" })
      .where(eq(schema.organizationTable.id, organizationId));
    const viewer = await createOrganizationMember({ role: "member" });
    await db.insert(schema.organizationMemberTable).values({
      organizationId,
      userId: viewer.user.id,
      role: "member",
      joinedAt: new Date(),
    });
    const foreign = await createOrganizationMember({ role: "owner" });
    const { app } = createApp();
    async function api(
      path: string,
      method = "GET",
      body?: unknown,
      status = 200,
    ) {
      const res = await app.request(`/api${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.status, `${method} ${path}`).toBe(status);
      return res.ok ? res.json() : undefined;
    }
    const intent = {
      organizationId,
      name: "Faster setup",
      objective: "Shorten onboarding",
      successCriteria: "Median below three days",
      ownerId: owner.user.id,
      status: "active",
    };
    mockAuthenticatedSession(owner.user);
    await api("/initiative", "POST", { ...intent, successCriteria: " " }, 400);
    await api("/initiative", "POST", intent, 400);
    const initiative = await api("/initiative", "POST", {
      ...intent,
      targetDate: "2099-12-31",
    });
    const detail = `/initiative/${initiative.id}?organizationId=${organizationId}`;
    const command = (name: string) =>
      `/initiative/${initiative.id}/${name}?organizationId=${organizationId}`;
    const project = await api("/project", "POST", {
      organizationId,
      name: "Private pilot",
      summary: "Pilot",
      leadUserId: owner.user.id,
      status: "completed",
    });
    const visible = await api("/project", "POST", {
      organizationId,
      name: "Public rollout",
      summary: "Rollout",
      leadUserId: owner.user.id,
      status: "started",
    });
    await db
      .update(schema.projectTable)
      .set({ orgPrivilege: "none" })
      .where(eq(schema.projectTable.id, project.id));
    const { board } = await createBoardFixture({ organizationId });
    await db
      .update(schema.boardTable)
      .set({ orgPrivilege: "none" })
      .where(eq(schema.boardTable.id, board.id));
    await api(command("projects"), "PUT", { projectId: visible.id });
    await api(command("projects"), "PUT", { projectId: project.id });
    const second = await api("/initiative", "POST", {
      ...intent,
      targetDate: "2099-12-31",
      name: "Other objective",
    });
    const candidates = `/initiative/${second.id}/eligible-projects?organizationId=${organizationId}`;
    const unassigned = await api("/project", "POST", {
      organizationId,
      name: "Unassigned rollout",
      summary: "Ready to include",
      leadUserId: owner.user.id,
    });
    expect(await api(candidates)).toEqual([
      { id: unassigned.id, name: unassigned.name },
    ]);
    await api(
      `/initiative/${second.id}/projects?organizationId=${organizationId}`,
      "PUT",
      { projectId: project.id },
      409,
    );
    await api(`/project/${unassigned.id}/archive`, "PUT");
    expect(await api(candidates)).toEqual([]);
    await api(command("resources"), "POST", {
      resourceType: "board",
      resourceId: board.id,
      relationship: "supporting",
    });
    await api(command("updates"), "POST", {
      content: "Still above the target",
      health: "at-risk",
    });
    expect(await api(detail)).toMatchObject({
      rollup: { total: 2, completed: 1, active: 1 },
      latestUpdate: { health: "at-risk" },
      resources: [{ resourceId: board.id }],
    });
    await api(detail, "PATCH", { slug: "onboarding" });
    expect(
      await api(
        `/initiative/resolve/${initiative.slug}?organizationId=${organizationId}`,
      ),
    ).toMatchObject({ id: initiative.id, slug: "onboarding" });
    mockAuthenticatedSession(viewer.user);
    const limited = await api(detail);
    expect(limited).toMatchObject({
      rollup: { total: 1, completed: 0, active: 1 },
      projects: [{ id: visible.id }],
      resources: [],
    });
    expect(limited.projects[0].viewerPrivilege).toBe("view");
    expect(await api(`/project?organizationId=${organizationId}`)).toEqual([
      expect.objectContaining({ id: visible.id, viewerPrivilege: "view" }),
    ]);
    expect(JSON.stringify(limited)).not.toContain(project.id);
    await api(detail, "PATCH", { objective: "unauthorized" }, 403);
    const digest = await api(
      `/initiative/digest?organizationId=${organizationId}`,
    );
    expect(digest.attention).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: initiative.id, reasons: ["at-risk"] }),
        expect.objectContaining({ id: visible.id, reasons: ["no-update"] }),
      ]),
    );
    expect(digest.updates).toEqual([
      expect.objectContaining({
        id: initiative.id,
        content: "Still above the target",
      }),
    ]);
    expect(JSON.stringify(digest)).not.toContain(project.id);
    mockAuthenticatedSession(foreign.user);
    await api(
      `/initiative/${initiative.id}?organizationId=${foreign.organization.id}`,
      "GET",
      undefined,
      404,
    );
    mockAuthenticatedSession(owner.user);
    await api(detail, "PATCH", { archived: true });
    expect(await api(`/project/${visible.id}`)).toMatchObject({
      id: visible.id,
      status: "started",
    });
    await api(detail, "PATCH", { archived: false });
    await api(command(`projects/${project.id}`), "DELETE");
    expect(await api(detail)).toMatchObject({
      rollup: { total: 1, completed: 0, active: 1 },
    });
  });

  it("counts what its projects hold toward an initiative, and lists an overdue milestone in the digest", async () => {
    const owner = await createOrganizationMember({ role: "owner" });
    const organizationId = owner.organization.id;
    await db
      .update(schema.organizationTable)
      .set({ defaultResourcePrivilege: "view" })
      .where(eq(schema.organizationTable.id, organizationId));
    const viewer = await createOrganizationMember({ role: "member" });
    await db.insert(schema.organizationMemberTable).values({
      organizationId,
      userId: viewer.user.id,
      role: "member",
      joinedAt: new Date(),
    });
    const { app } = createApp();
    async function api(path: string, method = "GET", body?: unknown) {
      const res = await app.request(`/api${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(
        res.status,
        `${method} ${path}${res.ok ? "" : `: ${await res.text()}`}`,
      ).toBe(200);
      return res.json();
    }
    async function createTask(status: string) {
      const { board, columns } = await createBoardFixture({ organizationId });
      const [task] = await db
        .insert(schema.taskTable)
        .values({
          boardId: board.id,
          title: `Installer ${status}`,
          status,
          columnId: (status === "done" ? columns.done : columns.todo).id,
          priority: "low",
          number: 1,
          position: 1,
        })
        .returning();
      if (!task) throw new Error("Task fixture failed");
      return task;
    }
    mockAuthenticatedSession(owner.user);
    const pilot = await api("/project", "POST", {
      organizationId,
      name: "Installer pilot",
      summary: "Three installers, unaided",
      leadUserId: owner.user.id,
      status: "started",
    });
    const rollout = await api("/project", "POST", {
      organizationId,
      name: "Public rollout",
      summary: "Everyone",
      leadUserId: owner.user.id,
      status: "completed",
    });
    await db
      .update(schema.projectTable)
      .set({ startDate: "2099-01-05", targetDate: "2099-06-30" })
      .where(eq(schema.projectTable.id, pilot.id));
    const initiative = await api("/initiative", "POST", {
      organizationId,
      name: "Faster customer onboarding",
      objective: "Sign in within a day",
      successCriteria: "Nine of ten installs unaided",
      ownerId: owner.user.id,
      status: "active",
      targetDate: "2099-12-31",
    });
    for (const projectId of [pilot.id, rollout.id]) {
      await api(
        `/initiative/${initiative.id}/projects?organizationId=${organizationId}`,
        "PUT",
        { projectId },
      );
    }
    const done = await createTask("done");
    const open = await createTask("to-do");
    const canceled = await createTask("canceled");
    const late = await createTask("in-progress");
    for (const task of [done, open, canceled, late]) {
      await api(`/project/${pilot.id}/tickets`, "POST", {
        taskId: task.id,
      });
    }
    const shipped = await api(`/project/${pilot.id}/milestones`, "POST", {
      name: "Signed Windows binaries",
      rank: 0,
    });
    const field = await api(`/project/${pilot.id}/milestones`, "POST", {
      name: "Field pilot with three installers",
      rank: 1,
    });
    for (const task of [done, open]) {
      await api(`/project/${pilot.id}/tickets/${task.id}`, "PUT", {
        projectMilestoneId: shipped.id,
      });
    }
    await api(`/project/${pilot.id}/tickets/${late.id}`, "PUT", {
      projectMilestoneId: field.id,
    });
    await api(`/project/${pilot.id}/milestones/${shipped.id}/complete`, "PUT");
    await api(`/project/${pilot.id}/milestones/${field.id}`, "PUT", {
      name: field.name,
      description: "",
      targetDate: "2000-01-01",
      rank: 1,
    });

    const detail = `/initiative/${initiative.id}?organizationId=${organizationId}`;
    const shown = await api(detail);
    // a canceled ticket counts toward nothing; the initiative sums what its projects hold
    expect(shown.rollup).toMatchObject({
      total: 2,
      completed: 1,
      active: 1,
      tickets: { completed: 1, eligible: 3 },
      milestones: { completed: 1, total: 2 },
    });
    const [first, second] = shown.projects;
    expect(first).toMatchObject({
      id: pilot.id,
      summary: "Three installers, unaided",
      leadUserName: owner.user.name,
      progress: { completed: 1, eligible: 3, percent: (1 / 3) * 100 },
      milestones: [
        {
          id: shipped.id,
          completedAt: expect.any(String),
          progress: { completed: 1, eligible: 2, percent: 50 },
        },
        {
          id: field.id,
          targetDate: "2000-01-01",
          completedAt: null,
          progress: { completed: 0, eligible: 1, percent: 0 },
        },
      ],
    });
    expect(first.startDate).toBe("2099-01-05");
    expect(first.targetDate).toBe("2099-06-30");
    expect(second).toMatchObject({
      id: rollout.id,
      progress: { completed: 0, eligible: 0, percent: null },
      milestones: [],
    });

    // the project page's path: which initiative the open project belongs to
    expect(await api(`/project/${pilot.id}`)).toMatchObject({
      initiative: { id: initiative.id, name: "Faster customer onboarding" },
    });

    const digestPath = `/initiative/digest?organizationId=${organizationId}`;
    const milestoneRows = (digest: {
      attention: Array<Record<string, unknown>>;
    }) => digest.attention.filter((row) => row.kind === "milestone");
    // one milestone is overdue and open, with one ticket still open: listed. The other is completed: not.
    expect(milestoneRows(await api(digestPath))).toEqual([
      expect.objectContaining({
        id: field.id,
        projectId: pilot.id,
        projectName: "Installer pilot",
        slug: pilot.slug,
        reasons: ["overdue"],
        openCount: 1,
      }),
    ]);
    // a project's row names the initiative it sits in, as the digest draws it
    expect(await api(digestPath)).toMatchObject({
      attention: expect.arrayContaining([
        expect.objectContaining({
          kind: "project",
          id: pilot.id,
          initiative: expect.objectContaining({
            id: initiative.id,
            name: "Faster customer onboarding",
          }),
        }),
      ]),
    });

    // a project the viewer cannot see contributes nothing: no tickets, no milestones, no digest row
    await db
      .update(schema.projectTable)
      .set({ orgPrivilege: "none" })
      .where(eq(schema.projectTable.id, pilot.id));
    mockAuthenticatedSession(viewer.user);
    const limited = await api(detail);
    expect(limited.rollup).toMatchObject({
      total: 1,
      tickets: { completed: 0, eligible: 0 },
      milestones: { completed: 0, total: 0 },
    });
    expect(JSON.stringify(limited)).not.toContain(pilot.id);
    expect(milestoneRows(await api(digestPath))).toEqual([]);
  });

  it("a page knows its lead team by name, and carries the updates of the projects it holds", async () => {
    const owner = await createOrganizationMember({ role: "owner" });
    const organizationId = owner.organization.id;
    await db
      .update(schema.organizationTable)
      .set({ defaultResourcePrivilege: "view" })
      .where(eq(schema.organizationTable.id, organizationId));
    const viewer = await createOrganizationMember({ role: "member" });
    await db.insert(schema.organizationMemberTable).values({
      organizationId,
      userId: viewer.user.id,
      role: "member",
      joinedAt: new Date(),
    });
    const teamId = randomUUID();
    await db.insert(schema.teamTable).values({
      id: teamId,
      name: "Platform",
      organizationId,
      createdAt: new Date(),
    });
    const { app } = createApp();
    async function api(path: string, method = "GET", body?: unknown) {
      const res = await app.request(`/api${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(
        res.status,
        `${method} ${path}${res.ok ? "" : `: ${await res.text()}`}`,
      ).toBe(200);
      return res.json();
    }
    type Shown = {
      leadTeamName: string | null;
      updates: {
        kind: string;
        name: string;
        slug: string | null;
        content: string;
        health: string | null;
        authorName: string | null;
      }[];
    };

    mockAuthenticatedSession(owner.user);
    const initiative = await api("/initiative", "POST", {
      organizationId,
      name: "Faster customer onboarding",
      objective: "Sign in within a day",
      successCriteria: "Nine of ten installs unaided",
      ownerId: owner.user.id,
      status: "active",
      targetDate: "2099-12-31",
      leadTeamId: teamId,
    });
    const pilot = await api("/project", "POST", {
      organizationId,
      name: "Installer pilot",
      summary: "Three installers, unaided",
      leadUserId: owner.user.id,
      status: "started",
    });
    const hidden = await api("/project", "POST", {
      organizationId,
      name: "Secret rollout",
      summary: "Not for the viewer",
      leadUserId: owner.user.id,
      status: "started",
    });
    for (const projectId of [pilot.id, hidden.id]) {
      await api(
        `/initiative/${initiative.id}/projects?organizationId=${organizationId}`,
        "PUT",
        { projectId },
      );
    }
    await api(
      `/initiative/${initiative.id}/updates?organizationId=${organizationId}`,
      "POST",
      { content: "The pilot is live.", health: "at-risk" },
    );
    await api(`/project/${pilot.id}/updates`, "POST", {
      content: "Signed binaries still fail.",
      health: "off-track",
    });
    await api(`/project/${hidden.id}/updates`, "POST", {
      content: "Quietly slipped.",
      health: "on-track",
    });

    const path = `/initiative/${initiative.id}?organizationId=${organizationId}`;
    const shown = (await api(path)) as Shown;
    // the page's header names the team; a team is not its id
    expect(shown.leadTeamName).toBe("Platform");
    // one stream, newest first, each saying what it is on
    expect(
      shown.updates.map((row) => [row.kind, row.name, row.content]),
    ).toEqual([
      ["project", "Secret rollout", "Quietly slipped."],
      ["project", "Installer pilot", "Signed binaries still fail."],
      ["initiative", "Faster customer onboarding", "The pilot is live."],
    ]);
    expect(shown.updates[1]).toMatchObject({
      slug: pilot.slug,
      health: "off-track",
      authorName: owner.user.name,
    });
    expect(shown.updates[2]).toMatchObject({ slug: initiative.slug });

    // a project the viewer cannot see keeps its updates to itself
    await db
      .update(schema.projectTable)
      .set({ orgPrivilege: "none" })
      .where(eq(schema.projectTable.id, hidden.id));
    mockAuthenticatedSession(viewer.user);
    const limited = (await api(path)) as Shown;
    expect(limited.updates.map((row) => row.name)).toEqual([
      "Installer pilot",
      "Faster customer onboarding",
    ]);
    expect(JSON.stringify(limited)).not.toContain(hidden.id);
    expect(limited.leadTeamName).toBe("Platform");
  });
});
