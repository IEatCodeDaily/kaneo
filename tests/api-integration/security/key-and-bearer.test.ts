import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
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
 * K4b — how a request proves who it is (x-api-key, bearer API key, bearer
 * session, malformed bearer, revoked key).
 * K4c — a bearer credential wins over the cookie on the same request.
 */

const origin = "http://localhost:5173";
const json = { "content-type": "application/json" };

type App = ReturnType<typeof createApp>["app"];

function cookieHeader(res: Response): string {
  return (res.headers.getSetCookie?.() ?? [])
    .map((cookie) => cookie.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

async function signUp(app: App, email: string) {
  const res = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { ...json, Origin: origin },
    body: JSON.stringify({
      name: "Security Test User",
      email,
      password: "password-12345678",
    }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { token: string; user: { id: string } };
  return { token: body.token, userId: body.user.id, cookie: cookieHeader(res) };
}

async function addMember(organizationId: string, userId: string) {
  await db.insert(schema.organizationMemberTable).values({
    organizationId,
    userId,
    role: "member",
    joinedAt: new Date(),
  });
}

async function createAgentKey(app: App, organizationId: string, name: string) {
  const res = await app.request("/api/agent", {
    method: "POST",
    headers: json,
    body: JSON.stringify({
      organizationId,
      name,
      permissions: { board: ["read"] },
    }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; key: string };
}

describe("API integration: credential precedence and bearer handling", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("accepts an agent key by x-api-key and by Authorization: Bearer, and refuses it once revoked", async () => {
    const owner = await createOrganizationMember({ role: "owner" });
    mockAuthenticatedSession(owner.user);
    const { app } = createApp();
    const { id: agentId, key } = await createAgentKey(
      app,
      owner.organization.id,
      "Read bot",
    );
    mockAnonymousSession();

    const path = `/api/board?organizationId=${owner.organization.id}`;
    expect((await app.request(path)).status).toBe(401);
    expect(
      (await app.request(path, { headers: { "x-api-key": key } })).status,
    ).toBe(200);
    expect(
      (
        await app.request(path, {
          headers: { authorization: `Bearer ${key}` },
        })
      ).status,
    ).toBe(200);

    const [disabled] = await db
      .update(schema.apikeyTable)
      .set({ enabled: false })
      .where(eq(schema.apikeyTable.referenceId, agentId))
      .returning();
    const second = `kaneo_agent_${randomUUID()}`;
    await db.insert(schema.apikeyTable).values({
      ...disabled,
      id: randomUUID(),
      enabled: true,
      start: second.slice(0, 16),
      key: createHash("sha256").update(second).digest("base64url"),
    });
    expect(
      (await app.request(path, { headers: { "x-api-key": second } })).status,
    ).toBe(200);
    expect(
      (await app.request(path, { headers: { "x-api-key": key } })).status,
    ).toBe(401);
    expect(
      (await app.request(path, { headers: { authorization: `Bearer ${key}` } }))
        .status,
    ).toBe(401);

    mockAuthenticatedSession(owner.user);
    const removed = await app.request(`/api/agent/${agentId}`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    mockAnonymousSession();

    expect(
      (await app.request(path, { headers: { "x-api-key": second } })).status,
    ).toBe(401);
    expect(
      (
        await app.request(path, {
          headers: { authorization: `Bearer ${second}` },
        })
      ).status,
    ).toBe(401);
  });

  it("authenticates a session bearer token without the cookie and refuses a malformed or bogus bearer even with a valid cookie", async () => {
    const owner = await createOrganizationMember({ role: "owner" });
    const { app } = createApp();
    const user = await signUp(app, `bearer-${randomUUID()}@example.com`);
    await addMember(owner.organization.id, user.userId);
    const path = `/api/board?organizationId=${owner.organization.id}`;

    // The cookie works, and the same session's token works on its own.
    expect(
      (await app.request(path, { headers: { cookie: user.cookie } })).status,
    ).toBe(200);
    expect(
      (
        await app.request(path, {
          headers: { authorization: `Bearer ${user.token}` },
        })
      ).status,
    ).toBe(200);

    // A malformed Authorization header is refused before the cookie is read.
    for (const malformed of [
      "Bearer",
      "Bearer ",
      "Bearer a b",
      `Bearer ${user.token} extra`,
    ]) {
      const res = await app.request(path, {
        headers: { authorization: malformed, cookie: user.cookie },
      });
      expect(res.status, malformed).toBe(401);
    }

    // A well-formed bearer that matches neither a key nor a session is also
    // refused; the cookie is not a fallback once a bearer is present.
    const bogus = await app.request(path, {
      headers: {
        authorization: `Bearer ${randomUUID()}`,
        cookie: user.cookie,
      },
    });
    expect(bogus.status).toBe(401);
  });

  it("lets the bearer win over a cookie for a different user", async () => {
    const ownerA = await createOrganizationMember({ role: "owner" });
    const ownerB = await createOrganizationMember({ role: "owner" });
    const { app } = createApp();
    const userA = await signUp(app, `cookie-a-${randomUUID()}@example.com`);
    const userB = await signUp(app, `bearer-b-${randomUUID()}@example.com`);
    await addMember(ownerA.organization.id, userA.userId);
    await addMember(ownerB.organization.id, userB.userId);

    const pathA = `/api/board?organizationId=${ownerA.organization.id}`;
    const pathB = `/api/board?organizationId=${ownerB.organization.id}`;

    // Each identity on its own: A is a member of A only, B of B only.
    expect(
      (await app.request(pathA, { headers: { cookie: userA.cookie } })).status,
    ).toBe(200);
    expect(
      (await app.request(pathB, { headers: { cookie: userB.cookie } })).status,
    ).toBe(200);
    expect(
      (await app.request(pathA, { headers: { cookie: userB.cookie } })).status,
    ).toBe(403);
    expect(
      (
        await app.request(pathB, {
          headers: { authorization: `Bearer ${userB.token}` },
        })
      ).status,
    ).toBe(200);

    // A's cookie + B's bearer session -> the request is B.
    expect(
      (
        await app.request(pathB, {
          headers: {
            cookie: userA.cookie,
            authorization: `Bearer ${userB.token}`,
          },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(pathA, {
          headers: {
            cookie: userA.cookie,
            authorization: `Bearer ${userB.token}`,
          },
        })
      ).status,
    ).toBe(403);

    // A's cookie + B's bearer API key -> the request is B (the key's agent).
    const session = mockAuthenticatedSession(ownerB.user);
    const { key } = await createAgentKey(
      app,
      ownerB.organization.id,
      "B read bot",
    );
    session.mockRestore();
    expect(
      (await app.request(pathA, { headers: { cookie: userA.cookie } })).status,
    ).toBe(200);
    expect(
      (await app.request(pathB, { headers: { cookie: userA.cookie } })).status,
    ).toBe(403);

    expect(
      (
        await app.request(pathB, {
          headers: { cookie: userA.cookie, authorization: `Bearer ${key}` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request(pathA, {
          headers: { cookie: userA.cookie, authorization: `Bearer ${key}` },
        })
      ).status,
    ).toBe(403);
  });
});
