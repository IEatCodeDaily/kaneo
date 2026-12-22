// The app reads KANEO_API_URL / ALLOW_EMBEDDING / TEAMS_* at module scope, so
// this file must set them before anything (helpers included) imports the app
// chain. Import order is significant: this module is first.
import "./cross-site-env";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import db, { schema } from "../../../apps/api/src/database";
import { resolveTicketIdentity } from "../../../apps/api/src/identity/resolve-ticket-identity";
import { createApp } from "../../../apps/api/src/index";
import { resetTestDatabase } from "../helpers/database";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";

/**
 * K7 (+ teams, same env-sensitive app) — two behaviours that only exist when
 * the app is configured for cross-site deployment, so the environment is set
 * BEFORE the app module is imported:
 *
 *  - with ALLOW_EMBEDDING on an https API the cross-site cookie guard restores
 *    the SameSite=Lax guarantees: unsafe methods from another site are refused
 *    with or without a cookie, cookie-bearing cross-site GETs are refused
 *    unless they are top-level navigations, and OAuth callback paths are exempt;
 *  - the Teams endpoints answer as today: messages need a Bot Framework bearer
 *    token, and the anonymous link preview only reveals the org name and the
 *    key already in the URL.
 */

const clientOrigin = "http://localhost:5173"; // KANEO_CLIENT_URL default
const evil = "http://evil.example";
const json = { "content-type": "application/json" };

beforeEach(async () => {
  await resetTestDatabase();
});

describe("cross-site cookie guard (K7)", () => {
  it("refuses unsafe methods from another site, with or without a cookie", async () => {
    const { app } = createApp();

    for (const headers of [
      { ...json, Origin: evil },
      { ...json, Origin: evil, cookie: "better-auth.session_token=x" },
    ]) {
      const res = await app.request("/api/board", {
        method: "POST",
        headers,
        body: "{}",
      });
      expect(res.status).toBe(403);
      expect(await res.text()).toBe("Forbidden");
      // the guard's own 403 still carries the CORS wrapper's headers
      expect(res.headers.get("vary")).toBe("Origin");
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(res.headers.get("access-control-allow-credentials")).toBe("true");
      expect(res.headers.get("access-control-expose-headers")).toBe(
        "electric-handle,electric-offset,electric-cursor,electric-schema",
      );
    }

    // the app's own origin passes the guard (and hits auth/validation instead)
    const trusted = await app.request("/api/board", {
      method: "POST",
      headers: { ...json, Origin: clientOrigin },
      body: "{}",
    });
    expect(trusted.status).toBe(401);

    // server-to-server callers send neither signal and pass the guard
    const noSignals = await app.request("/api/board", {
      method: "POST",
      headers: json,
      body: "{}",
    });
    expect(noSignals.status).toBe(401);
  });

  it("refuses cookie-bearing cross-site GETs except top-level navigations", async () => {
    const { app } = createApp();
    const cookie = "better-auth.session_token=x";

    const blocked = await app.request("/api/health", {
      headers: { Origin: evil, cookie },
    });
    expect(blocked.status).toBe(403);

    const navigated = await app.request("/api/health", {
      headers: {
        Origin: evil,
        cookie,
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
      },
    });
    expect(navigated.status).toBe(200);

    // no cookie attached: nothing worth protecting
    const cookieless = await app.request("/api/health", {
      headers: { Origin: evil, "sec-fetch-site": "cross-site" },
    });
    expect(cookieless.status).toBe(200);
  });

  it("trusts Fetch Metadata same-site/same-origin/none over Origin", async () => {
    const { app } = createApp();
    const cookie = "better-auth.session_token=x";

    // Sec-Fetch-Site says same-origin/none even though Origin is foreign: the
    // Fetch Metadata signal is primary, so these pass
    for (const site of ["same-origin", "none"]) {
      const res = await app.request("/api/health", {
        headers: { Origin: evil, cookie, "sec-fetch-site": site },
      });
      expect(res.status).toBe(200);
    }

    // same-site with a cookie but without a navigation mode is still blocked
    const sameSite = await app.request("/api/health", {
      headers: { Origin: evil, cookie, "sec-fetch-site": "same-site" },
    });
    expect(sameSite.status).toBe(403);

    // an unsafe method from a declared same-origin client passes the guard
    const post = await app.request("/api/board", {
      method: "POST",
      headers: { ...json, Origin: evil, "sec-fetch-site": "same-origin" },
      body: "{}",
    });
    expect(post.status).toBe(401);
  });

  it("refuses a cross-site WebSocket upgrade that carries a cookie", async () => {
    const { app } = createApp();
    const upgrade = (Origin: string) =>
      app.request("/api/ws/user", {
        headers: {
          Origin,
          cookie: "better-auth.session_token=x",
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-version": "13",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        },
      });
    expect((await upgrade(clientOrigin)).status).toBe(401);
    const res = await upgrade(evil);
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
  });

  it("exempts OAuth callback paths", async () => {
    const { app } = createApp();
    for (const path of [
      "/api/auth/callback/github",
      "/api/auth/oauth2/callback/github",
    ]) {
      const post = (Origin: string) =>
        app.request(path, {
          method: "POST",
          headers: { ...json, Origin, cookie: "better-auth.session_token=x" },
          body: "{}",
        });
      const trusted = await post(clientOrigin);
      const foreign = await post(evil);
      expect(trusted.status).not.toBe(403);
      expect(foreign.status).toBe(trusted.status);
      expect(await foreign.text()).toBe(await trusted.text());
      expect(foreign.headers.get("location")).toBe(
        trusted.headers.get("location"),
      );
    }
  });
});

describe("teams endpoints (configured)", () => {
  it("refuses messages without a valid Bot Framework bearer token", async () => {
    const { app } = createApp();

    const serviceUrl = "https://smba.trafficmanager.net/apac/";
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        keys: [{ ...jwk, kid: "bot", endorsements: ["msteams"] }],
      }),
    );
    const token = await new SignJWT({ serviceurl: serviceUrl })
      .setProtectedHeader({ alg: "RS256", kid: "bot" })
      .setIssuer("https://api.botframework.com")
      .setAudience("teams-app-id")
      .setExpirationTime("5m")
      .sign(privateKey);
    const post = (bearer?: string) =>
      app.request("/api/teams/messages", {
        method: "POST",
        headers: bearer ? { ...json, authorization: `Bearer ${bearer}` } : json,
        body: JSON.stringify({
          type: "message",
          channelId: "msteams",
          serviceUrl,
        }),
      });
    const accepted = await post(token);
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({});
    const [header, claims, signature] = token.split(".");
    const changed =
      (signature.startsWith("A") ? "B" : "A") + signature.slice(1);
    for (const bearer of [undefined, `${header}.${claims}.${changed}`]) {
      const refused = await post(bearer);
      expect(refused.status).toBe(401);
      expect(await refused.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("omits private ticket details from anonymous previews", async () => {
    const { app } = createApp();

    const res = await app.request("/api/teams/link-preview?org=acme&key=abc-1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    // the org slug does not exist, so only the (already public) key is shown
    expect(html).toContain(
      '<meta property="og:title" content="ABC-1 | Kaneo">',
    );

    // Ask for an existing private ticket without a session.
    const member = await createOrganizationMember({ role: "owner" });
    const { board, columns } = await createBoardFixture({
      organizationId: member.organization.id,
      slug: "ABC",
    });
    expect(board.isPublic).toBe(false);
    const title = "Private acquisition agenda 427";
    await db
      .insert(schema.taskTable)
      .values({
        boardId: board.id,
        columnId: columns.todo.id,
        userId: member.user.id,
        title,
        status: "to-do",
        priority: "medium",
        number: 1,
        position: 1,
      });
    expect(
      await resolveTicketIdentity(member.organization.slug, "ABC-1"),
    ).toMatchObject({ title });
    const named = await app.request(
      `/api/teams/link-preview?org=${member.organization.slug}&key=abc-1`,
    );
    expect(named.status).toBe(200);
    const namedHtml = await named.text();
    expect(namedHtml).toContain(
      `<meta property="og:title" content="${member.organization.name} · ABC-1 | Kaneo">`,
    );
    expect(namedHtml).not.toContain(title);

    // malformed org / key are rejected
    for (const query of [
      "org=&key=abc-1",
      "org=bad/slug&key=abc-1",
      "org=acme&key=notakey",
      "org=acme&key=",
      "key=abc-1",
    ]) {
      const refused = await app.request(`/api/teams/link-preview?${query}`);
      expect(refused.status).toBe(404);
      expect(await refused.text()).toBe("404 Not Found");
    }
  });
});
