import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * KFL-444 "Customize Home": the nav-layout endpoints through the real app
 * chain — saving and reading your own layout, scope isolation, the admin gate
 * on team layouts, cross-organization refusal, and validation.
 */

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function createTeam(organizationId: string, name = "Platform") {
  const [team] = await db
    .insert(schema.teamTable)
    .values({ id: `team-${randomUUID()}`, organizationId, name, createdAt: new Date() })
    .returning();
  return team;
}

async function addTeamMember(teamId: string, userId: string) {
  await db
    .insert(schema.teamMemberTable)
    .values({ id: `team-member-${randomUUID()}`, teamId, userId, createdAt: new Date() });
}

describe("nav layout", () => {
  let owner: Awaited<ReturnType<typeof createOrganizationMember>>;
  let app: ReturnType<typeof createApp>["app"];

  beforeEach(async () => {
    await resetTestDatabase();
    owner = await createOrganizationMember({ role: "owner" });
    mockAuthenticatedSession(owner.user);
    app = createApp().app;
  });

  it("saves and reads back the caller's own layout", async () => {
    const items = [
      { key: "myTasks", hidden: false },
      { key: "inbox", hidden: true },
    ];
    const saved = await app.request(
      "/api/nav-layout/me",
      jsonInit("PUT", { organizationId: owner.organization.id, items }),
    );
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(items);

    const read = await app.request(
      `/api/nav-layout?organizationId=${owner.organization.id}`,
    );
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ me: items, teams: {} });
  });

  it("resets to the default on null", async () => {
    await app.request(
      "/api/nav-layout/me",
      jsonInit("PUT", {
        organizationId: owner.organization.id,
        items: [{ key: "inbox", hidden: true }],
      }),
    );
    const reset = await app.request(
      "/api/nav-layout/me",
      jsonInit("PUT", { organizationId: owner.organization.id, items: null }),
    );
    expect(reset.status).toBe(200);
    const read = await app.request(
      `/api/nav-layout?organizationId=${owner.organization.id}`,
    );
    expect(await read.json()).toEqual({ me: null, teams: {} });
  });

  it("never leaks one person's layout to another", async () => {
    await app.request(
      "/api/nav-layout/me",
      jsonInit("PUT", {
        organizationId: owner.organization.id,
        items: [{ key: "inbox", hidden: true }],
      }),
    );
    const { user: other } = await createOrganizationMember({
      organizationName: "Same",
    });
    // A second member of the SAME organization sees no personal layout.
    await db
      .insert(schema.organizationMemberTable)
      .values({
        organizationId: owner.organization.id,
        userId: other.id,
        role: "member",
        joinedAt: new Date(),
      });
    mockAuthenticatedSession(other);
    const read = await app.request(
      `/api/nav-layout?organizationId=${owner.organization.id}`,
    );
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ me: null, teams: {} });
  });

  it("an admin saves a team layout that only that team's members read", async () => {
    const team = await createTeam(owner.organization.id);
    const { user: member } = await createOrganizationMember();
    await db
      .insert(schema.organizationMemberTable)
      .values({
        organizationId: owner.organization.id,
        userId: member.id,
        role: "member",
        joinedAt: new Date(),
      });
    await addTeamMember(team.id, member.id);

    const items = [
      { key: "tickets", hidden: false },
      { key: "repos", hidden: true },
    ];
    const saved = await app.request(
      `/api/nav-layout/team/${team.id}`,
      jsonInit("PUT", { organizationId: owner.organization.id, items }),
    );
    expect(saved.status).toBe(200);

    mockAuthenticatedSession(member);
    const read = await app.request(
      `/api/nav-layout?organizationId=${owner.organization.id}`,
    );
    expect(await read.json()).toEqual({ me: null, teams: { [team.id]: items } });

    // Someone outside the team does not see it.
    const outsider = await createOrganizationMember();
    await db
      .insert(schema.organizationMemberTable)
      .values({
        organizationId: owner.organization.id,
        userId: outsider.user.id,
        role: "member",
        joinedAt: new Date(),
      });
    mockAuthenticatedSession(outsider.user);
    const otherRead = await app.request(
      `/api/nav-layout?organizationId=${owner.organization.id}`,
    );
    expect(await otherRead.json()).toEqual({ me: null, teams: {} });
  });

  it("refuses a non-admin on a team layout", async () => {
    const team = await createTeam(owner.organization.id);
    const { user: member } = await createOrganizationMember();
    await db
      .insert(schema.organizationMemberTable)
      .values({
        organizationId: owner.organization.id,
        userId: member.id,
        role: "member",
        joinedAt: new Date(),
      });
    mockAuthenticatedSession(member);
    const response = await app.request(
      `/api/nav-layout/team/${team.id}`,
      jsonInit("PUT", {
        organizationId: owner.organization.id,
        items: [{ key: "tickets", hidden: true }],
      }),
    );
    expect(response.status).toBe(403);
  });

  it("refuses a team from another organization", async () => {
    const foreign = await createOrganizationMember({ role: "owner" });
    const foreignTeam = await createTeam(foreign.organization.id);
    const response = await app.request(
      `/api/nav-layout/team/${foreignTeam.id}`,
      jsonInit("PUT", {
        organizationId: owner.organization.id,
        items: [{ key: "tickets", hidden: true }],
      }),
    );
    expect(response.status).toBe(404);
  });

  it("answers 401 to anonymous callers on every route", async () => {
    mockAnonymousSession();
    const gets = await app.request(
      `/api/nav-layout?organizationId=${owner.organization.id}`,
    );
    expect(gets.status).toBe(401);
    const puts = await app.request(
      "/api/nav-layout/me",
      jsonInit("PUT", { organizationId: owner.organization.id, items: null }),
    );
    expect(puts.status).toBe(401);
  });

  it("rejects unknown keys, duplicates and oversized lists with 400", async () => {
    for (const items of [
      [{ key: "not-a-page", hidden: false }],
      [
        { key: "inbox", hidden: false },
        { key: "inbox", hidden: true },
      ],
      Array.from({ length: 51 }, () => ({ key: "inbox", hidden: false })),
    ]) {
      const response = await app.request(
        "/api/nav-layout/me",
        jsonInit("PUT", { organizationId: owner.organization.id, items }),
      );
      expect(response.status, JSON.stringify(items.slice(0, 2))).toBe(400);
    }
    // Team-page keys do not belong in a personal layout.
    const mixed = await app.request(
      "/api/nav-layout/me",
      jsonInit("PUT", {
        organizationId: owner.organization.id,
        items: [{ key: "tickets", hidden: false }],
      }),
    );
    expect(mixed.status).toBe(400);
  });
});
