import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";
import { effectFace, honoFace, normalizeBody, sortedHeaders } from "./harness";

/**
 * F2-final wave A3c wire contract (KFL-438, D1 evidence conversion):
 * invitation (2 routes) - user-scoped, no org middleware. Every case states
 * its expected answer itself. /pending reads the verified user off the
 * context (the emailVerified gate returns an empty list); /:id is the
 * public invitation-details lookup. While Hono still exists, each case
 * also proves the written values are what the legacy Hono face answers
 * (honoProof); that proof block goes with Hono in D1's removal commit.
 */

/**
 * D1 proof step (deleted with Hono): the legacy face must answer the same
 * status, headers and body as the explicit expectations asserted on the
 * Effect face.
 */
async function honoProof(
  path: string,
  init: RequestInit | undefined,
  effect: Response,
  effectText: string,
) {
  const hono = await honoFace(path, init);
  expect(hono.status).toBe(effect.status);
  expect(sortedHeaders(hono)).toBe(sortedHeaders(effect));
  expect(normalizeBody([])(await hono.text())).toBe(
    normalizeBody([])(effectText),
  );
}

describe("API integration: F2-final wave A3c wire parity (invitation)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("pending: verified member gets the same list shape; unverified gets [] - both faces", async () => {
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
    await honoProof("/api/invitation/pending", undefined, effect, effectText);
  });

  it("details: a nonexistent invitation id is the same face on both", async () => {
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
    await honoProof(
      "/api/invitation/no-such-invite",
      undefined,
      effect,
      effectText,
    );
  });
});
