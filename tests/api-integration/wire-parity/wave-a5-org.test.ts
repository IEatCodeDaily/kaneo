import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { boardKeyAliasTable } from "../../../apps/api/src/database/schema";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A5 wire contract (KFL-438, D1 evidence conversion):
 * organization (10 routes). Every case states its expected answer itself —
 * explicit status, body and the x-kaneo-face / content-type headers — with
 * writes read back from the database and volatile ids and timestamps
 * checked by type. While Hono still exists, each case also proves the
 * written values are what the legacy Hono face answers (honoProof); that
 * proof block goes with Hono in D1's removal commit.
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
  volatileFields: readonly string[] = orgVolatile,
) {
  const hono = await honoFace(path, init);
  expect(hono.status).toBe(effect.status);
  expect(sortedHeaders(hono)).toBe(sortedHeaders(effect));
  expect(normalizeBody(volatileFields)(await hono.text())).toBe(
    normalizeBody(volatileFields)(effectText),
  );
}

describe("API integration: F2-final wave A5 wire parity (organization)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("org-scoped reads: members, principals, identity-aliases - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const org = member.organization.id;
    const proofOrg = proofMember.organization.id;

    mockAuthenticatedSession(member.user);
    const effectMembers = await effectFace(`/api/organization/${org}/members`);
    const effectMembersText = await effectMembers.text();
    expect(effectMembers.status).toBe(200);
    expect(effectMembers.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectMembers.headers.get("content-type")).toBe("application/json");
    const members = JSON.parse(effectMembersText) as Record<string, unknown>[];
    expect(members.length).toBe(1);
    expect(members[0]).toMatchObject({
      id: member.user.id,
      name: member.user.name,
      email: member.user.email,
      role: "admin",
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/members`,
      undefined,
      effectMembers,
      effectMembersText,
    );

    mockAuthenticatedSession(member.user);
    const effectPrincipals = await effectFace(
      `/api/organization/${org}/principals`,
    );
    const effectPrincipalsText = await effectPrincipals.text();
    expect(effectPrincipals.status).toBe(200);
    expect(effectPrincipals.headers.get("x-kaneo-face")).toBe("effect");
    const principals = JSON.parse(effectPrincipalsText) as Record<
      string,
      unknown
    >[];
    expect(principals.length).toBe(1);
    expect(principals[0]).toMatchObject({
      id: member.user.id,
      email: member.user.email,
      kind: "user",
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/principals`,
      undefined,
      effectPrincipals,
      effectPrincipalsText,
    );

    mockAuthenticatedSession(member.user);
    const effectAliases = await effectFace(
      `/api/organization/${org}/identity-aliases`,
    );
    const effectAliasesText = await effectAliases.text();
    expect(effectAliases.status).toBe(200);
    expect(effectAliases.headers.get("x-kaneo-face")).toBe("effect");
    // The inventory holds the org's current slug and its alias lists.
    expect(JSON.parse(effectAliasesText)).toMatchObject({
      organization: { currentSlug: member.organization.slug },
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/identity-aliases`,
      undefined,
      effectAliases,
      effectAliasesText,
    );
  });

  it("visibility defaults: get, update, foreign-guard - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const org = member.organization.id;
    const proofOrg = proofMember.organization.id;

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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/visibility-defaults`,
      undefined,
      effectGet,
      effectGetText,
      [],
    );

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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/visibility-defaults`,
      setInit,
      effectSet,
      effectSetText,
      [],
    );

    // A non-member on a foreign org: the org-access guard rejects before
    // anything is served.
    mockAuthenticatedSession(proofMember.user);
    const effectForeign = await effectFace(
      `/api/organization/${org}/visibility-defaults`,
    );
    const effectForeignText = await effectForeign.text();
    expect(effectForeign.status).toBe(403);
    expect(effectForeign.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectForeignText).toBe(
      "You don't have access to this organization",
    );
    await honoProof(
      `/api/organization/${org}/visibility-defaults`,
      undefined,
      effectForeign,
      effectForeignText,
      [],
    );
  });

  it("slug rename + list + ticket identity - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const org = member.organization.id;
    const proofOrg = proofMember.organization.id;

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
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/slug`,
      jsonInit("PUT", { slug: "a5-org-b" }),
      effectSlug,
      effectSlugText,
      [],
    );

    // GET / (listOrganizations) - user-scoped: only the caller's org.
    mockAuthenticatedSession(member.user);
    const effectList = await effectFace("/api/organization");
    const effectListText = await effectList.text();
    expect(effectList.status).toBe(200);
    expect(effectList.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectList.headers.get("content-type")).toBe("application/json");
    const organizations = JSON.parse(effectListText) as Record<
      string,
      unknown
    >[];
    expect(organizations.length).toBe(1);
    expect(organizations[0]).toMatchObject({
      id: org,
      name: member.organization.name,
      role: "admin",
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof("/api/organization", undefined, effectList, effectListText);
  });

  it("instance-admin slug rename succeeds; avatar save/delete; ticket identity - both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const org = member.organization.id;
    const proofOrg = proofMember.organization.id;

    // Make both users instance admins (the user-table role): the slug
    // rename's inline gate passes and the rename EXECUTES.
    await db
      .update(schema.userTable)
      .set({ role: "admin" })
      .where(eq(schema.userTable.id, member.user.id));
    await db
      .update(schema.userTable)
      .set({ role: "admin" })
      .where(eq(schema.userTable.id, proofMember.user.id));

    mockAuthenticatedSession(member.user);
    const slugInit = jsonInit("PUT", { slug: "a5-admin-a" });
    const effectSlug = await effectFace(
      `/api/organization/${org}/slug`,
      slugInit,
    );
    const effectSlugText = await effectSlug.text();
    expect(effectSlug.status).toBe(200);
    expect(effectSlug.headers.get("x-kaneo-face")).toBe("effect");
    expect(JSON.parse(effectSlugText)).toMatchObject({
      id: org,
      slug: "a5-admin-a",
    });
    const persistedSlug = await db
      .select()
      .from(schema.organizationTable)
      .where(eq(schema.organizationTable.id, org))
      .limit(1);
    expect(persistedSlug[0]?.slug).toBe("a5-admin-a");
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/slug`,
      jsonInit("PUT", { slug: "a5-admin-b" }),
      effectSlug,
      effectSlugText,
      ["id", "slug"],
    );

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
    const saved = JSON.parse(effectAvatarText) as {
      id: string;
      url: string;
      size: number;
    };
    expect(Object.keys(saved).sort()).toEqual(["id", "size", "url"]);
    expect(saved.id).toBe(org);
    expect(saved.url).toContain("/api/organization/avatar/");
    expect(saved.size).toBe(70);
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/avatar`,
      avatarInit,
      effectAvatar,
      effectAvatarText,
      ["id", "url", "organizationId"],
    );

    mockAuthenticatedSession(member.user);
    const effectAvatarDelete = await effectFace(
      `/api/organization/${org}/avatar`,
      { method: "DELETE" },
    );
    const effectAvatarDeleteText = await effectAvatarDelete.text();
    expect(effectAvatarDelete.status).toBe(200);
    expect(effectAvatarDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectAvatarDeleteText).toBe('{"deleted":true}');
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofOrg}/avatar`,
      { method: "DELETE" },
      effectAvatarDelete,
      effectAvatarDeleteText,
      [],
    );
  });

  it("ticket identity: a board-key ticket resolves on both faces", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const proofMember = await createOrganizationMember({ role: "admin" });
    const fixture = await createBoardFixture({
      organizationId: member.organization.id,
      name: "Board E",
    });
    const proofFixture = await createBoardFixture({
      organizationId: proofMember.organization.id,
      name: "Board H",
    });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // Give each board a KEY ALIAS + a numbered task; the ticket key is
    // <alias>-<number>.
    await db.insert(boardKeyAliasTable).values({
      organizationId: member.organization.id,
      boardId: fixture.board.id,
      key: "A5X",
    });
    await db.insert(boardKeyAliasTable).values({
      organizationId: proofMember.organization.id,
      boardId: proofFixture.board.id,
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
    const proofTasks = await db
      .insert(schema.taskTable)
      .values({
        boardId: proofFixture.board.id,
        columnId: proofFixture.columns.todo.id,
        userId: proofMember.user.id,
        title: "A5 ticket task",
        number: 1,
        position: 0,
      })
      .returning();
    const proofTask = proofTasks[0];
    if (!proofTask) throw new Error("proof task insert failed");
    const slug = member.organization.slug;
    const proofSlug = proofMember.organization.slug;

    mockAuthenticatedSession(member.user);
    const effectTicket = await effectFace(
      `/api/organization/${slug}/ticket/A5X-1`,
    );
    const effectTicketText = await effectTicket.text();
    expect(effectTicket.status).toBe(200);
    expect(effectTicket.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectTicket.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectTicketText)).toMatchObject({
      ticketId: task.id,
      // Resolving through the A5X ALIAS still reports the board's
      // canonical key (the uppercased board slug).
      ticketKey: `${fixture.board.slug.toUpperCase()}-1`,
      organization: { id: member.organization.id, slug },
      board: { id: fixture.board.id },
    });
    mockAuthenticatedSession(proofMember.user);
    await honoProof(
      `/api/organization/${proofSlug}/ticket/A5X-1`,
      undefined,
      effectTicket,
      effectTicketText,
      [
        "ticketId",
        "ticketKey",
        "id",
        "slug",
        "organizationId",
        "boardId",
        "title",
        "key",
      ],
    );
  });
});
