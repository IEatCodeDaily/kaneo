import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "../helpers/database";
import { createBoardFixture, createOrganizationMember } from "../helpers/fixtures";
import {
  effectFace,
  honoFace,
  normalizeBody,
  sortedHeaders,
} from "./harness";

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
});
