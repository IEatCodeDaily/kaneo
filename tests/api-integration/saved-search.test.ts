import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createOrganizationMember } from "./helpers/fixtures";

type SavedSearchItem = {
  id: string;
  name: string;
  query: string;
  scope: "me" | "team" | "organization";
  teamId: string | null;
  createdBy: { id: string; name: string } | null;
  canEdit: boolean;
};

const jsonHeaders = { "content-type": "application/json" };

async function addMemberToOrganization(
  organizationId: string,
  role = "member",
) {
  const userId = `user-${randomUUID()}`;
  const [user] = await db
    .insert(schema.userTable)
    .values({
      id: userId,
      email: `${userId}@example.com`,
      emailVerified: true,
      name: `Member ${userId.slice(0, 8)}`,
    })
    .returning();
  await db.insert(schema.organizationMemberTable).values({
    organizationId,
    userId: user.id,
    role,
    joinedAt: new Date(),
  });
  return user;
}

async function createTeam(organizationId: string, userIds: string[] = []) {
  const teamId = `team-${randomUUID()}`;
  const [team] = await db
    .insert(schema.teamTable)
    .values({
      id: teamId,
      name: `Team ${teamId.slice(0, 8)}`,
      organizationId,
      createdAt: new Date(),
    })
    .returning();
  for (const userId of userIds) {
    await db
      .insert(schema.teamMemberTable)
      .values({ id: `tm-${randomUUID()}`, teamId: team.id, userId });
  }
  return team;
}

describe("API integration: saved searches", () => {
  const { app } = createApp();
  beforeEach(async () => {
    await resetTestDatabase();
  });

  const post = (body: unknown) =>
    app.request("/api/saved-search", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(body),
    });
  const list = (organizationId: string) =>
    app.request(`/api/saved-search?organizationId=${organizationId}`);
  const patch = (id: string, body: unknown) =>
    app.request(`/api/saved-search/${id}`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify(body),
    });
  const del = (id: string) =>
    app.request(`/api/saved-search/${id}`, { method: "DELETE" });

  it("creates a me search only its creator can see, not even an admin", async () => {
    const creator = await createOrganizationMember({ role: "admin" });
    const other = await addMemberToOrganization(
      creator.organization.id,
      "admin",
    );

    mockAuthenticatedSession(creator.user);
    const created = await post({
      organizationId: creator.organization.id,
      name: "My urgent",
      query: "priority:urgent",
      scope: "me",
    });
    expect(created.status).toBe(201);
    const item = (await created.json()) as SavedSearchItem;
    expect(item).toMatchObject({
      name: "My urgent",
      query: "priority:urgent",
      scope: "me",
      teamId: null,
      canEdit: true,
      createdBy: { id: creator.user.id },
    });

    const ownList = (await (await list(creator.organization.id)).json()) as {
      searches: SavedSearchItem[];
    };
    expect(ownList.searches.map((search) => search.id)).toEqual([item.id]);

    mockAuthenticatedSession(other);
    const adminList = (await (
      await list(creator.organization.id)
    ).json()) as { searches: SavedSearchItem[] };
    expect(adminList.searches).toEqual([]);
    // Cannot see -> 404 on change and delete, even for an admin.
    expect((await patch(item.id, { name: "hijack" })).status).toBe(404);
    expect((await del(item.id)).status).toBe(404);
  });

  it("shares with the whole organization; only creator and admins can edit", async () => {
    const creator = await createOrganizationMember();
    const member = await addMemberToOrganization(creator.organization.id);
    const admin = await addMemberToOrganization(
      creator.organization.id,
      "admin",
    );

    mockAuthenticatedSession(creator.user);
    const created = await post({
      organizationId: creator.organization.id,
      name: "Org wide",
      query: "is:open",
      scope: "organization",
    });
    expect(created.status).toBe(201);
    const item = (await created.json()) as SavedSearchItem;

    mockAuthenticatedSession(member);
    const memberList = (await (
      await list(creator.organization.id)
    ).json()) as { searches: SavedSearchItem[] };
    expect(memberList.searches).toHaveLength(1);
    expect(memberList.searches[0]?.canEdit).toBe(false);
    expect((await patch(item.id, { name: "nope" })).status).toBe(403);
    expect((await del(item.id)).status).toBe(403);

    mockAuthenticatedSession(admin);
    const adminList = (await (
      await list(creator.organization.id)
    ).json()) as { searches: SavedSearchItem[] };
    expect(adminList.searches[0]?.canEdit).toBe(true);
    const renamed = await patch(item.id, { name: "Admin rename" });
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as SavedSearchItem).name).toBe(
      "Admin rename",
    );
  });

  it("shares with a team: members and admins see it, others do not", async () => {
    const creator = await createOrganizationMember();
    const teammate = await addMemberToOrganization(creator.organization.id);
    const outsider = await addMemberToOrganization(creator.organization.id);
    const admin = await addMemberToOrganization(
      creator.organization.id,
      "admin",
    );
    const team = await createTeam(creator.organization.id, [
      creator.user.id,
      teammate.id,
    ]);

    // A member can only share with a team they belong to.
    mockAuthenticatedSession(outsider);
    expect(
      (
        await post({
          organizationId: creator.organization.id,
          name: "Outsider team share",
          query: "is:open",
          scope: "team",
          teamId: team.id,
        })
      ).status,
    ).toBe(403);

    mockAuthenticatedSession(creator.user);
    const created = await post({
      organizationId: creator.organization.id,
      name: "Team search",
      query: "assignee:me",
      scope: "team",
      teamId: team.id,
    });
    expect(created.status).toBe(201);
    const item = (await created.json()) as SavedSearchItem;
    expect(item.teamId).toBe(team.id);

    mockAuthenticatedSession(teammate);
    const teamList = (await (
      await list(creator.organization.id)
    ).json()) as { searches: SavedSearchItem[] };
    expect(teamList.searches.map((search) => search.id)).toEqual([item.id]);
    expect(teamList.searches[0]?.canEdit).toBe(false);

    mockAuthenticatedSession(outsider);
    const outsiderList = (await (
      await list(creator.organization.id)
    ).json()) as { searches: SavedSearchItem[] };
    expect(outsiderList.searches).toEqual([]);
    expect((await patch(item.id, { name: "nope" })).status).toBe(404);

    // Admins see and edit team searches of any team.
    mockAuthenticatedSession(admin);
    const adminList = (await (
      await list(creator.organization.id)
    ).json()) as { searches: SavedSearchItem[] };
    expect(adminList.searches.map((search) => search.id)).toEqual([item.id]);
    expect(adminList.searches[0]?.canEdit).toBe(true);

    // An admin may share with any team.
    const otherTeam = await createTeam(creator.organization.id);
    const widened = await patch(item.id, {
      scope: "team",
      teamId: otherTeam.id,
    });
    expect(widened.status).toBe(200);
    expect(((await widened.json()) as SavedSearchItem).teamId).toBe(
      otherTeam.id,
    );
  });

  it("validates the scope/team pairing and the field lengths", async () => {
    const creator = await createOrganizationMember();
    const team = await createTeam(creator.organization.id, [creator.user.id]);
    const foreign = await createOrganizationMember();
    const foreignTeam = await createTeam(foreign.organization.id);
    mockAuthenticatedSession(creator.user);

    const base = {
      organizationId: creator.organization.id,
      name: "Valid",
      query: "is:open",
    };
    expect((await post({ ...base, scope: "team" })).status).toBe(400);
    expect(
      (await post({ ...base, scope: "me", teamId: team.id })).status,
    ).toBe(400);
    expect(
      (
        await post({
          ...base,
          scope: "organization",
          teamId: team.id,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post({ ...base, scope: "team", teamId: foreignTeam.id })
      ).status,
    ).toBe(400);
    expect((await post({ ...base, scope: "everyone" })).status).toBe(400);
    expect((await post({ ...base, scope: "me", name: "" })).status).toBe(400);
    expect(
      (await post({ ...base, scope: "me", name: "x".repeat(81) })).status,
    ).toBe(400);
    expect((await post({ ...base, scope: "me", query: "" })).status).toBe(400);
    expect(
      (await post({ ...base, scope: "me", query: "x".repeat(1001) })).status,
    ).toBe(400);
  });

  it("deletes: creator and admins for shared; viewers get 403, strangers 404", async () => {
    const creator = await createOrganizationMember();
    const member = await addMemberToOrganization(creator.organization.id);
    const admin = await addMemberToOrganization(
      creator.organization.id,
      "admin",
    );
    const stranger = await createOrganizationMember();

    mockAuthenticatedSession(creator.user);
    const created = await post({
      organizationId: creator.organization.id,
      name: "Shared",
      query: "is:open",
      scope: "organization",
    });
    const item = (await created.json()) as SavedSearchItem;

    mockAuthenticatedSession(stranger.user);
    expect((await del(item.id)).status).toBe(404);

    mockAuthenticatedSession(member);
    expect((await del(item.id)).status).toBe(403);

    mockAuthenticatedSession(admin);
    const deleted = await del(item.id);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ success: true });

    mockAuthenticatedSession(creator.user);
    const after = (await (await list(creator.organization.id)).json()) as {
      searches: SavedSearchItem[];
    };
    expect(after.searches).toEqual([]);
  });

  it("keeps shared searches when the creator's account goes; me rows die with it", async () => {
    const creator = await createOrganizationMember();
    const admin = await addMemberToOrganization(
      creator.organization.id,
      "admin",
    );
    mockAuthenticatedSession(creator.user);
    const shared = (await (
      await post({
        organizationId: creator.organization.id,
        name: "Shared",
        query: "is:open",
        scope: "organization",
      })
    ).json()) as SavedSearchItem;
    const mine = (await (
      await post({
        organizationId: creator.organization.id,
        name: "Mine",
        query: "is:closed",
        scope: "me",
      })
    ).json()) as SavedSearchItem;

    // The account goes: memberships and rows on the user cascade, the
    // shared saved searches stay with a NULL creator.
    await db.delete(schema.userTable).where(eq(schema.userTable.id, creator.user.id));

    mockAuthenticatedSession(admin);
    const adminList = (await (
      await list(creator.organization.id)
    ).json()) as { searches: SavedSearchItem[] };
    expect(adminList.searches.map((search) => search.id)).toEqual([
      shared.id,
    ]);
    expect(adminList.searches[0]?.createdBy).toBeNull();
    expect(adminList.searches[0]?.canEdit).toBe(true);
    // The orphaned me row is unreachable for everyone.
    expect((await patch(mine.id, { name: "revive" })).status).toBe(404);
    expect((await del(mine.id)).status).toBe(404);
  });

  it("enforces the scope/team invariant in the database", async () => {
    const org = await createOrganizationMember();
    await expect(
      db.insert(schema.savedSearchTable).values({
        organizationId: org.organization.id,
        name: "Broken",
        query: "is:open",
        scope: "team",
        teamId: null,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(schema.savedSearchTable).values({
        organizationId: org.organization.id,
        name: "Broken",
        query: "is:open",
        scope: "me",
        teamId: "team-any",
      }),
    ).rejects.toThrow();
  });
});
