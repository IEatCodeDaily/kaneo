import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { boardKeyAliasTable } from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace } from "./harness";

/**
 * F2-final wave A5 wire contract (KFL-438, D1 evidence conversion):
 * organization (10 routes). Every case states its expected answer itself —
 * explicit status, body and the x-kaneo-face / content-type headers — with
 * writes read back from the database and volatile ids and timestamps
 * checked by type.
 */

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

describe("API integration: F2-final wave A5 wire parity (organization)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("org-scoped reads: members, principals, identity-aliases", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const org = member.organization.id;

    mockAuthenticatedSession(member.user);
    const effectMembers = await effectFace(`/api/organization/${org}/members`);
    const effectMembersText = await effectMembers.text();
    expect(effectMembers.status).toBe(200);
    expect(effectMembers.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectMembers.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectMembersText)).toEqual([
      {
        id: member.user.id,
        name: member.user.name,
        email: member.user.email,
        image: null,
        role: "admin",
      },
    ]);

    mockAuthenticatedSession(member.user);
    const effectPrincipals = await effectFace(
      `/api/organization/${org}/principals`,
    );
    const effectPrincipalsText = await effectPrincipals.text();
    expect(effectPrincipals.status).toBe(200);
    expect(effectPrincipals.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectPrincipalsText)).toEqual([
      {
        id: member.user.id,
        name: member.user.name,
        email: member.user.email,
        image: null,
        kind: "user",
      },
    ]);

    mockAuthenticatedSession(member.user);
    const effectAliases = await effectFace(
      `/api/organization/${org}/identity-aliases`,
    );
    const effectAliasesText = await effectAliases.text();
    expect(effectAliases.status).toBe(200);
    expect(effectAliases.headers.get("x-kaneo-face")).toBe("effect");
    // The inventory holds the org's current slug, its alias lists and
    // the per-board key inventory (no boards seeded in this org).
    expect(JSON.parse(effectAliasesText)).toEqual({
      organization: { currentSlug: member.organization.slug, aliases: [] },
      boards: [],
    });
  });

  it("visibility defaults: get, update, foreign-guard", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const org = member.organization.id;

    mockAuthenticatedSession(member.user);
    const effectGet = await effectFace(
      `/api/organization/${org}/visibility-defaults`,
    );
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectGet.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectGetText)).toEqual({
      defaultResourcePrivilege: "manage",
      resourceTypes: ["board", "repo", "table", "project", "initiative"],
    });

    const setInit = jsonInit("PUT", { defaultResourcePrivilege: "view" });
    mockAuthenticatedSession(member.user);
    const effectSet = await effectFace(
      `/api/organization/${org}/visibility-defaults`,
      setInit,
    );
    const effectSetText = await effectSet.text();
    expect(effectSet.status).toBe(200);
    expect(effectSet.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectSetText)).toEqual({
      defaultResourcePrivilege: "view",
      resourceTypes: ["board", "repo", "table", "project", "initiative"],
    });
    const persisted = await db
      .select()
      .from(schema.organizationTable)
      .where(eq(schema.organizationTable.id, org))
      .limit(1);
    expect(persisted[0]?.defaultResourcePrivilege).toBe("view");

    // A non-member on a foreign org: the org-access guard rejects before
    // anything is served.
    const foreign = await createOrganizationMember({ role: "admin" });
    mockAuthenticatedSession(foreign.user);
    const effectForeign = await effectFace(
      `/api/organization/${org}/visibility-defaults`,
    );
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectForeignText).toBe(
      "You don't have access to this organization",
    );
  });

  it("slug rename + list + ticket identity", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const org = member.organization.id;

    // PUT /:organizationId/slug - fixture users are never instance
    // admins: the promoted inline gate's 403.
    const slugInit = jsonInit("PUT", { slug: "a5-org-a" });
    mockAuthenticatedSession(member.user);
    const effectSlug = await effectFace(
      `/api/organization/${org}/slug`,
      slugInit,
    );
    const effectSlugText = await effectSlug.text();
    expect(effectSlug.status).toBe(403);
    expect(effectSlug.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectSlugText).toBe("Instance administrator required");

    // GET / (listOrganizations) - user-scoped: only the caller's org.
    mockAuthenticatedSession(member.user);
    const effectList = await effectFace("/api/organization");
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectList.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectListText)).toEqual([
      {
        id: org,
        name: member.organization.name,
        slug: member.organization.slug,
        logo: null,
        role: "admin",
      },
    ]);
  });

  it("instance-admin slug rename succeeds; avatar save/delete; ticket identity", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const org = member.organization.id;

    // Make both users instance admins (the user-table role): the slug
    // rename's inline gate passes and the rename EXECUTES.
    await db
      .update(schema.userTable)
      .set({ role: "admin" })
      .where(eq(schema.userTable.id, member.user.id));

    mockAuthenticatedSession(member.user);
    const slugInit = jsonInit("PUT", { slug: "a5-admin-a" });
    const effectSlug = await effectFace(
      `/api/organization/${org}/slug`,
      slugInit,
    );
    const effectSlugText = await effectSlug.text();
    expect(effectSlug.status).toBe(200);
    expect(effectSlug.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectSlugText)).toEqual({
      id: org,
      slug: "a5-admin-a",
    });
    const persistedSlug = await db
      .select()
      .from(schema.organizationTable)
      .where(eq(schema.organizationTable.id, org))
      .limit(1);
    expect(persistedSlug[0]?.slug).toBe("a5-admin-a");

    // Avatar save/delete on each face.
    const PNG =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const avatarInit = jsonInit("PUT", { contentType: "image/png", data: PNG });
    mockAuthenticatedSession(member.user);
    const effectAvatar = await effectFace(
      `/api/organization/${org}/avatar`,
      avatarInit,
    );
    const effectAvatarText = await effectAvatar.text();
    expect(effectAvatar.status).toBe(200);
    expect(effectAvatar.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectAvatarText)).toEqual({
      id: org,
      url: `/api/organization/avatar/${org}`,
      size: 70,
    });
    const persistedAvatar = await db
      .select({ logo: schema.organizationTable.logo })
      .from(schema.organizationTable)
      .where(eq(schema.organizationTable.id, org))
      .limit(1);
    expect(persistedAvatar[0]?.logo).toBe(`data:image/png;base64,${PNG}`);

    mockAuthenticatedSession(member.user);
    const effectAvatarDelete = await effectFace(
      `/api/organization/${org}/avatar`,
      { method: "DELETE" },
    );
    const effectAvatarDeleteText = await effectAvatarDelete.text();
    expect(effectAvatarDelete.status).toBe(200);
    expect(effectAvatarDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectAvatarDeleteText).toBe('{"deleted":true}');
    const clearedAvatar = await db
      .select({ logo: schema.organizationTable.logo })
      .from(schema.organizationTable)
      .where(eq(schema.organizationTable.id, org))
      .limit(1);
    expect(clearedAvatar[0]?.logo).toBeNull();
  });

  it("ticket identity: a board-key ticket resolves", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // Give each board a KEY ALIAS + a numbered task; the ticket key is
    // <alias>-<number>.
    await db.insert(boardKeyAliasTable).values({
      organizationId: member.organization.id,
      boardId: fixture.board.id,
      key: "A5X",
    });
    const insertedTasks = await db
      .insert(schema.taskTable)
      .values({
        boardId: fixture.board.id,
        columnId: fixture.columns.todo.id,
        userId: member.user.id,
        title: "A5 ticket task",
        number: 1,
        position: 0,
      })
      .returning();
    const task = insertedTasks[0];
    if (!task) throw new Error("task insert failed");
    const slug = member.organization.slug;

    mockAuthenticatedSession(member.user);
    const effectTicket = await effectFace(
      `/api/organization/${slug}/ticket/A5X-1`,
    );
    const effectTicketText = await effectTicket.text();
    expect(effectTicket.status).toBe(200);
    expect(effectTicket.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectTicket.headers.get("content-type")).toBe("application/json");
    // The whole resolved identity: resolving through the A5X ALIAS still
    // reports the board's canonical key (the uppercased board slug).
    expect(JSON.parse(effectTicketText)).toEqual({
      ticketId: task.id,
      ticketKey: `${fixture.board.slug.toUpperCase()}-1`,
      number: 1,
      title: "A5 ticket task",
      organization: { id: member.organization.id, slug },
      board: { id: fixture.board.id, key: fixture.board.slug.toUpperCase() },
      resolution: {
        usedOrganizationAlias: false,
        usedBoardAlias: true,
        usedLegacyId: false,
      },
    });
  });
});
