import { createHash, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { createApp } from "../../../apps/api/src/index";
import { mockAuthenticatedSession } from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * K6 — the remaining unauthenticated edges, driven through the real app:
 *
 *  - public form submission: a 100 000 UTF-16 code unit body passes the cap
 *    (and reaches the form lookup → 404 for an unknown slug), 100 001 is 413,
 *    and the cap counts UTF-16 code units, not bytes (a ~199 KB body of
 *    two-byte é characters passes). Unknown-slug 404, required-field 400 and
 *    unknown-field 400 are already pinned in tests/api-integration/data-table.test.ts.
 *  - the GitHub delegation callback: a provider error or missing code is
 *    `denied`; a state nobody knows is `failed`; a state issued to another
 *    session answers `failed` and consumes nothing — the row survives for its
 *    rightful owner; the rightful session's request consumes the row (the code
 *    exchange then fails because no real GitHub token exists, which still
 *    redirects with a result, never a 500).
 */

const json = { "content-type": "application/json" };

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** Body of exactly `codeUnits` UTF-16 code units with `unit` inside a JSON string. */
function formBody(codeUnits: number, unit = " ") {
  const skeleton = (fill: string) => JSON.stringify({ values: { note: fill } });
  const ascii = skeleton("");
  if (unit === " ") {
    // trailing spaces are valid JSON padding
    return ascii + " ".repeat(codeUnits - ascii.length);
  }
  // multi-byte filler inside the string: raw.length stays one code unit per char
  const prefix = `{"values":{"note":"`;
  const suffix = `"}}`;
  return (
    prefix + unit.repeat(codeUnits - prefix.length - suffix.length) + suffix
  );
}

describe("POST /api/public-form/:slug — the size cap (K6)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("accepts 100 000 code units and refuses 100 001", async () => {
    const { app } = createApp();

    const atCap = await app.request("/api/public-form/no-such-form", {
      method: "POST",
      headers: json,
      body: formBody(100_000),
    });
    // past the cap, into the form lookup: unknown slug → 404
    expect(atCap.status).toBe(404);
    expect(await atCap.text()).toBe("Form not found");

    const overCap = await app.request("/api/public-form/no-such-form", {
      method: "POST",
      headers: json,
      body: formBody(100_001),
    });
    expect(overCap.status).toBe(413);
    expect(await overCap.text()).toBe("Payload too large");
  });

  it("counts UTF-16 code units, not bytes", async () => {
    const { app } = createApp();
    // 100 000 code units of "é" serialize to ~199 000 UTF-8 bytes: a
    // byte-based cap would 413 this; the code-unit cap passes it to the 404.
    const body = formBody(100_000, "é");
    expect(body.length).toBe(100_000);
    expect(new TextEncoder().encode(body).length).toBeGreaterThan(100_000);

    const res = await app.request("/api/public-form/no-such-form", {
      method: "POST",
      headers: json,
      body,
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Form not found");
  });

  it("refuses an unknown slug regardless of body", async () => {
    const { app } = createApp();
    const res = await app.request("/api/public-form/does-not-exist", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ values: {} }),
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Form not found");
  });
});

describe("GET /api/github-delegation/callback (K6)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  async function seedDelegationState(
    userId: string,
    sessionId: string,
  ): Promise<string> {
    const state = `delegation-${randomUUID()}`;
    await db.insert(schema.githubDelegationStateTable).values({
      userId,
      sessionId,
      stateHash: sha256(state),
      expiresAt: new Date(Date.now() + 600_000),
    });
    return state;
  }

  it("answers denied for a provider error or a missing code, failed for an unknown state", async () => {
    const { app } = createApp();
    const member = await createOrganizationMember({ role: "owner" });
    mockAuthenticatedSession(member.user);

    const deniedCases = [
      "?error=access_denied&state=x",
      "?state=x", // no code
    ];
    for (const query of deniedCases) {
      const res = await app.request(`/api/github-delegation/callback${query}`);
      expect(res.status).toBe(303);
      expect(
        new URL(res.headers.get("location") ?? "").searchParams.get(
          "github-delegation",
        ),
      ).toBe("denied");
    }

    const unknown = await app.request(
      "/api/github-delegation/callback?state=nobody-knows&code=c",
    );
    expect(unknown.status).toBe(303);
    expect(
      new URL(unknown.headers.get("location") ?? "").searchParams.get(
        "github-delegation",
      ),
    ).toBe("failed");
  });

  it("refuses a state issued to another session and consumes nothing", async () => {
    const { app } = createApp();
    const member = await createOrganizationMember({ role: "owner" });
    const other = await createOrganizationMember({ role: "owner" });
    for (const user of [member.user, other.user]) {
      await db.insert(schema.sessionTable).values({
        id: `session-${user.id}`,
        userId: user.id,
        token: `token-${user.id}`,
        expiresAt: new Date(Date.now() + 600_000),
      });
    }
    mockAuthenticatedSession(member.user);

    const otherSessionState = await seedDelegationState(
      member.user.id,
      `session-${other.user.id}`, // issued to another session
    );
    const res = await app.request(
      `/api/github-delegation/callback?state=${otherSessionState}&code=c`,
    );
    expect(res.status).toBe(303);
    expect(
      new URL(res.headers.get("location") ?? "").searchParams.get(
        "github-delegation",
      ),
    ).toBe("failed");

    // the state row survives: nothing was consumed
    const survivors = await db.select().from(schema.githubDelegationStateTable);
    expect(survivors).toHaveLength(1);
    expect(survivors[0].stateHash).toBe(sha256(otherSessionState));

    // the rightful session consumes it (the GitHub exchange then fails —
    // there is no real code — but the request answers with a redirect)
    const ownState = await seedDelegationState(
      member.user.id,
      `session-${member.user.id}`,
    );
    const own = await app.request(
      `/api/github-delegation/callback?state=${ownState}&code=c`,
    );
    expect(own.status).toBe(303);
    const remaining = await db.select().from(schema.githubDelegationStateTable);
    expect(remaining).toHaveLength(1); // only the foreign-session row remains
    expect(remaining[0].stateHash).not.toBe(sha256(ownState));
  });
});
