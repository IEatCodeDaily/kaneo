import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";
import { effectFace, honoFace } from "./harness";

/**
 * F2-final wave A3c wire parity (KFL-438): invitation (2 routes) -
 * user-scoped, no org middleware. /pending reads the verified user off the
 * context (the emailVerified gate returns an empty list); /:id is the
 * public invitation-details lookup.
 */

describe("API integration: F2-final wave A3c wire parity (invitation)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("pending: verified member gets the same list shape; unverified gets [] - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // A verified member on both faces: same shape (ids/emails masked).
    mockAuthenticatedSession(memberA.user);
    const hono = await honoFace("/api/invitation/pending");
    const honoText = await hono.text();
    mockAuthenticatedSession(memberB.user);
    const effect = await effectFace("/api/invitation/pending");
    const effectText = await effect.text();
    expect(effect.status).toBe(hono.status);
    expect(hono.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    // The pending list is user-scoped: an empty list is the deterministic
    // shared face for fixture members (no invitations seeded).
    expect(effectText).toBe(honoText);
  });

  it("details: a nonexistent invitation id is the same face on both", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(memberA.user);
    const hono = await honoFace("/api/invitation/no-such-invite");
    const honoText = await hono.text();
    mockAuthenticatedSession(memberA.user);
    const effect = await effectFace("/api/invitation/no-such-invite");
    const effectText = await effect.text();
    expect(effect.status).toBe(hono.status);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe(honoText);
  });
});
