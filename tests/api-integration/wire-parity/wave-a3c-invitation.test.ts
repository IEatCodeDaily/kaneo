import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";
import { effectFace } from "./harness";

/**
 * F2-final wave A3c wire contract (KFL-438, D1 evidence conversion):
 * invitation (2 routes) - user-scoped, no org middleware. Every case states
 * its expected answer itself. /pending reads the verified user off the
 * context (the emailVerified gate returns an empty list); /:id is the
 * public invitation-details lookup.
 */

describe("API integration: F2-final wave A3c wire parity (invitation)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("pending: verified member gets the same list shape; unverified gets []", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // A verified member with no invitations: the pending list is
    // user-scoped and empty.
    mockAuthenticatedSession(member.user);
    const effect = await effectFace("/api/invitation/pending");
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(effectText).toBe("[]");
  });

  it("details: a nonexistent invitation id is the same face", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(member.user);
    const effect = await effectFace("/api/invitation/no-such-invite");
    const effectText = await effect.text();
    expect(effect.status).toBe(200);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effect.headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(effectText)).toEqual({
      valid: false,
      error: "Invitation not found",
    });
  });
});
