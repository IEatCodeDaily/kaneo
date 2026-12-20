import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A5 wire parity (KFL-438): organization (10 routes).
 */

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const orgVolatile = [
  "id",
  "organizationId",
  "createdAt",
  "updatedAt",
  "email",
  "userId",
  "name",
  "currentSlug",
  "organizationSlug",
  "slug",
];

describe("API integration: F2-final wave A5 wire parity (organization)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("org-scoped reads: members, principals, identity-aliases - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const orgA = memberA.organization.id;
    const orgB = memberB.organization.id;

    mockAuthenticatedSession(memberA.user);
    const honoMembers = await honoFace(`/api/organization/${orgA}/members`);
    const honoMembersText = await honoMembers.text();
    mockAuthenticatedSession(memberB.user);
    const effectMembers = await effectFace(`/api/organization/${orgB}/members`);
    const effectMembersText = await effectMembers.text();
    expect(effectMembers.status).toBe(honoMembers.status);
    expect(honoMembers.status).toBe(200);
    expect(effectMembers.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(orgVolatile)(effectMembersText)).toBe(
      normalizeBody(orgVolatile)(honoMembersText),
    );
    expect(sortedHeaders(effectMembers)).toBe(sortedHeaders(honoMembers));

    mockAuthenticatedSession(memberA.user);
    const honoPrincipals = await honoFace(
      `/api/organization/${orgA}/principals`,
    );
    const honoPrincipalsText = await honoPrincipals.text();
    mockAuthenticatedSession(memberB.user);
    const effectPrincipals = await effectFace(
      `/api/organization/${orgB}/principals`,
    );
    const effectPrincipalsText = await effectPrincipals.text();
    expect(effectPrincipals.status).toBe(honoPrincipals.status);
    expect(honoPrincipals.status).toBe(200);
    expect(effectPrincipals.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(orgVolatile)(effectPrincipalsText)).toBe(
      normalizeBody(orgVolatile)(honoPrincipalsText),
    );
    expect(sortedHeaders(effectPrincipals)).toBe(sortedHeaders(honoPrincipals));

    mockAuthenticatedSession(memberA.user);
    const honoAliases = await honoFace(
      `/api/organization/${orgA}/identity-aliases`,
    );
    const honoAliasesText = await honoAliases.text();
    mockAuthenticatedSession(memberB.user);
    const effectAliases = await effectFace(
      `/api/organization/${orgB}/identity-aliases`,
    );
    const effectAliasesText = await effectAliases.text();
    expect(effectAliases.status).toBe(honoAliases.status);
    expect(honoAliases.status).toBe(200);
    expect(effectAliases.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(orgVolatile)(effectAliasesText)).toBe(
      normalizeBody(orgVolatile)(honoAliasesText),
    );
    expect(sortedHeaders(effectAliases)).toBe(sortedHeaders(honoAliases));
  });

  it("visibility defaults: get, update, foreign-guard - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Board A",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const orgA = memberA.organization.id;
    const orgB = memberB.organization.id;

    mockAuthenticatedSession(memberA.user);
    const honoGet = await honoFace(
      `/api/organization/${orgA}/visibility-defaults`,
    );
    const honoGetText = await honoGet.text();
    mockAuthenticatedSession(memberB.user);
    const effectGet = await effectFace(
      `/api/organization/${orgB}/visibility-defaults`,
    );
    const effectGetText = await effectGet.text();
    expect(effectGet.status).toBe(honoGet.status);
    expect(honoGet.status).toBe(200);
    expect(effectGet.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(orgVolatile)(effectGetText)).toBe(
      normalizeBody(orgVolatile)(honoGetText),
    );
    expect(sortedHeaders(effectGet)).toBe(sortedHeaders(honoGet));

    mockAuthenticatedSession(memberA.user);
    const honoSet = await honoFace(
      `/api/organization/${orgA}/visibility-defaults`,
      jsonInit("PUT", { defaultResourcePrivilege: "view" }),
    );
    const honoSetText = await honoSet.text();
    mockAuthenticatedSession(memberB.user);
    const effectSet = await effectFace(
      `/api/organization/${orgB}/visibility-defaults`,
      jsonInit("PUT", { defaultResourcePrivilege: "view" }),
    );
    const effectSetText = await effectSet.text();
    expect(effectSet.status).toBe(honoSet.status);
    expect(honoSet.status).toBe(200);
    expect(effectSet.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(orgVolatile)(effectSetText)).toBe(
      normalizeBody(orgVolatile)(honoSetText),
    );
    expect(sortedHeaders(effectSet)).toBe(sortedHeaders(honoSet));

    // A non-managing member on a foreign org: the guarded face.
    mockAuthenticatedSession(memberB.user);
    const honoForeign = await honoFace(
      `/api/organization/${orgA}/visibility-defaults`,
    );
    const honoForeignText = await honoForeign.text();
    mockAuthenticatedSession(memberB.user);
    const effectForeign = await effectFace(
      `/api/organization/${orgA}/visibility-defaults`,
    );
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(honoForeign.status);
    // A non-member reads nothing: both faces answer the org-resolution
    // 403 (instrumented gate run: DENY on both faces at orgAccess).
    expect(honoForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody([])(effectForeignText)).toBe(
      normalizeBody([])(honoForeignText),
    );
    expect(sortedHeaders(effectForeign)).toBe(sortedHeaders(honoForeign));
    void fixtureA;
  });

  it("slug rename + list + ticket identity - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const orgA = memberA.organization.id;
    const orgB = memberB.organization.id;

    // PUT /:organizationId/slug
    mockAuthenticatedSession(memberA.user);
    const honoSlug = await honoFace(
      `/api/organization/${orgA}/slug`,
      jsonInit("PUT", { slug: "a5-org-a" }),
    );
    const honoSlugText = await honoSlug.text();
    mockAuthenticatedSession(memberB.user);
    const effectSlug = await effectFace(
      `/api/organization/${orgB}/slug`,
      jsonInit("PUT", { slug: "a5-org-b" }),
    );
    const effectSlugText = await effectSlug.text();
    expect(effectSlug.status).toBe(honoSlug.status);
    // Fixture users are never instance admins: both faces answer the
    // promoted inline gate's 403.
    expect(honoSlug.status).toBe(403);
    expect(effectSlug.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(orgVolatile.concat(["slug"]))(effectSlugText)).toBe(
      normalizeBody(orgVolatile.concat(["slug"]))(honoSlugText),
    );
    expect(sortedHeaders(effectSlug)).toBe(sortedHeaders(honoSlug));

    // GET / (listOrganizations) - user-scoped.
    mockAuthenticatedSession(memberA.user);
    const honoList = await honoFace("/api/organization");
    const honoListText = await honoList.text();
    mockAuthenticatedSession(memberB.user);
    const effectList = await effectFace("/api/organization");
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(honoList.status);
    expect(honoList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    expect(normalizeBody(orgVolatile)(effectListText)).toBe(
      normalizeBody(orgVolatile)(honoListText),
    );
    expect(sortedHeaders(effectList)).toBe(sortedHeaders(honoList));
  });

  it("instance-admin slug rename succeeds; avatar save/delete; ticket identity - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: memberB.organization.id,
      name: "Board B",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const orgA = memberA.organization.id;
    const orgB = memberB.organization.id;

    // Make both users instance admins (the user-table role): the slug
    // rename's inline gate passes and the rename EXECUTES.
    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.userTable)
      .set({ role: "admin" })
      .where(eq(schema.userTable.id, memberA.user.id));
    await db
      .update(schema.userTable)
      .set({ role: "admin" })
      .where(eq(schema.userTable.id, memberB.user.id));

    mockAuthenticatedSession(memberA.user);
    const honoSlug = await honoFace(
      `/api/organization/${orgA}/slug`,
      jsonInit("PUT", { slug: "a5-admin-a" }),
    );
    const honoSlugText = await honoSlug.text();
    mockAuthenticatedSession(memberB.user);
    const effectSlug = await effectFace(
      `/api/organization/${orgB}/slug`,
      jsonInit("PUT", { slug: "a5-admin-b" }),
    );
    const effectSlugText = await effectSlug.text();
    expect(effectSlug.status).toBe(honoSlug.status);
    expect(honoSlug.status).toBe(200);
    expect(effectSlug.headers.get("x-kaneo-face")).toBe("effect");
    expect(
      normalizeBody(orgVolatile.concat(["slug"]))(effectSlugText),
    ).toBe(normalizeBody(orgVolatile.concat(["slug"]))(honoSlugText));
    expect(sortedHeaders(effectSlug)).toBe(sortedHeaders(honoSlug));

    // Avatar save/delete on each face.
    const PNG =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    mockAuthenticatedSession(memberA.user);
    const honoAvatar = await honoFace(
      `/api/organization/${orgA}/avatar`,
      jsonInit("PUT", { contentType: "image/png", data: PNG }),
    );
    const honoAvatarText = await honoAvatar.text();
    mockAuthenticatedSession(memberB.user);
    const effectAvatar = await effectFace(
      `/api/organization/${orgB}/avatar`,
      jsonInit("PUT", { contentType: "image/png", data: PNG }),
    );
    const effectAvatarText = await effectAvatar.text();
    expect(effectAvatar.status).toBe(honoAvatar.status);
    expect(honoAvatar.status).toBe(200);
    expect(effectAvatar.headers.get("x-kaneo-face")).toBe("effect");
    expect(Object.keys(JSON.parse(effectAvatarText)).sort()).toEqual(
      Object.keys(JSON.parse(honoAvatarText)).sort(),
    );
    expect(sortedHeaders(effectAvatar)).toBe(sortedHeaders(honoAvatar));

    mockAuthenticatedSession(memberA.user);
    const honoAvatarDelete = await honoFace(
      `/api/organization/${orgA}/avatar`,
      { method: "DELETE" },
    );
    const honoAvatarDeleteText = await honoAvatarDelete.text();
    mockAuthenticatedSession(memberB.user);
    const effectAvatarDelete = await effectFace(
      `/api/organization/${orgB}/avatar`,
      { method: "DELETE" },
    );
    const effectAvatarDeleteText = await effectAvatarDelete.text();
    expect(effectAvatarDelete.status).toBe(honoAvatarDelete.status);
    expect(honoAvatarDelete.status).toBe(200);
    expect(effectAvatarDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectAvatarDeleteText).toBe(honoAvatarDeleteText);
  });

  it("ticket identity: a board-key ticket resolves on both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const fixtureA = await createBoardFixture({
      organizationId: memberA.organization.id,
      name: "Board A",
    });
    const fixtureB = await createBoardFixture({
      organizationId: memberB.organization.id,
      name: "Board B",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // Give each board a KEY ALIAS + a numbered task; the ticket key is
    // <alias>-<number>.
    const { eq } = await import("drizzle-orm");
    const { boardKeyAliasTable } = await import(
      "../../../apps/api/src/database/schema"
    );
    await db.insert(boardKeyAliasTable).values({
      organizationId: memberA.organization.id,
      boardId: fixtureA.board.id,
      key: "A5X",
    });
    await db.insert(boardKeyAliasTable).values({
      organizationId: memberB.organization.id,
      boardId: fixtureB.board.id,
      key: "A5X",
    });
    await db.insert(schema.taskTable).values({
      boardId: fixtureA.board.id,
      columnId: fixtureA.columns.todo.id,
      userId: memberA.user.id,
      title: "A5 ticket task",
      number: 1,
      position: 0,
    });
    await db.insert(schema.taskTable).values({
      boardId: fixtureB.board.id,
      columnId: fixtureB.columns.todo.id,
      userId: memberB.user.id,
      title: "A5 ticket task",
      number: 1,
      position: 0,
    });
    const slugA = memberA.organization.slug;
    const slugB = memberB.organization.slug;

    mockAuthenticatedSession(memberA.user);
    const honoTicket = await honoFace(
      `/api/organization/${slugA}/ticket/A5X-1`,
    );
    const honoTicketText = await honoTicket.text();
    mockAuthenticatedSession(memberB.user);
    const effectTicket = await effectFace(
      `/api/organization/${slugB}/ticket/A5X-1`,
    );
    const effectTicketText = await effectTicket.text();
    expect(effectTicket.status).toBe(honoTicket.status);
    expect(honoTicket.status).toBe(200);
    expect(effectTicket.headers.get("x-kaneo-face")).toBe("effect");
    // The resolved identity echoes per-face ids/slugs/keys.
    expect(
      normalizeBody([
        "ticketId",
        "ticketKey",
        "id",
        "slug",
        "organizationId",
        "boardId",
        "title",
        "key",
      ])(effectTicketText),
    ).toBe(
      normalizeBody([
        "ticketId",
        "ticketKey",
        "id",
        "slug",
        "organizationId",
        "boardId",
        "title",
        "key",
      ])(honoTicketText),
    );
    expect(sortedHeaders(effectTicket)).toBe(sortedHeaders(honoTicket));
  });
});
