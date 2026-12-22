// The app reads KANEO_API_URL / ALLOW_EMBEDDING / TEAMS_* at module scope, so
// this file must set them before anything (helpers included) imports the app
// chain. Import order is significant: this module is first.
import "./cross-site-env";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../apps/api/src/index";
import { mockAuthenticatedSession } from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * K7 (+ teams, same env-sensitive app) — two behaviours that only exist when
 * the app is configured for cross-site deployment, so the environment is set
 * BEFORE the app module is imported (dynamic import inside beforeAll):
 *
 *  - with ALLOW_EMBEDDING on an https API the cross-site cookie guard restores
 *    the SameSite=Lax guarantees: unsafe methods from another site are refused
 *    with or without a cookie, cookie-bearing cross-site GETs are refused
 *    unless they are top-level navigations, and OAuth callback paths are exempt;
 *  - the Teams endpoints answer as today: messages need a Bot Framework bearer
 *    token, and the anonymous link preview only reveals the org name and the
 *    key already in the URL (no task lookup).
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
    const res = await app.request("/api/ws/user", {
      headers: {
        Origin: evil,
        cookie: "better-auth.session_token=x",
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
  });

  it("exempts OAuth callback paths", async () => {
    const { app } = createApp();
    for (const path of [
      "/api/auth/callback/github",
      "/api/auth/oauth2/callback/github",
    ]) {
      const res = await app.request(path, {
        method: "POST",
        headers: {
          ...json,
          Origin: evil,
          cookie: "better-auth.session_token=x",
        },
        body: "{}",
      });
      // exempted from the guard, then answered by Better Auth
      expect(res.status).not.toBe(403);
    }
  });
});

describe("teams endpoints (configured)", () => {
  it("refuses messages without a valid Bot Framework bearer token", async () => {
    const { app } = createApp();

    const anonymous = await app.request("/api/teams/messages", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ type: "message" }),
    });
    expect(anonymous.status).toBe(401);
    expect(await anonymous.text()).toBe('{"error":"unauthorized"}');

    const forged = await app.request("/api/teams/messages", {
      method: "POST",
      headers: { ...json, authorization: "Bearer not-a-bot-token" },
      body: JSON.stringify({ type: "message" }),
    });
    expect(forged.status).toBe(401);
    expect(await forged.text()).toBe('{"error":"unauthorized"}');
  });

  it("previews a link without any task lookup", async () => {
    const { app } = createApp();

    const res = await app.request("/api/teams/link-preview?org=acme&key=abc-1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    // the org slug does not exist, so only the (already public) key is shown
    expect(html).toContain(
      '<meta property="og:title" content="ABC-1 | Kaneo">',
    );
    // no task data in the anonymous preview
    expect(html).not.toContain("task");

    // a known organization name is shown, still without any task lookup
    const member = await createOrganizationMember({ role: "owner" });
    mockAuthenticatedSession(member.user);
    const named = await app.request(
      `/api/teams/link-preview?org=${member.organization.slug}&key=abc-1`,
    );
    expect(named.status).toBe(200);
    const namedHtml = await named.text();
    expect(namedHtml).toContain(
      `<meta property="og:title" content="${member.organization.name} · ABC-1 | Kaneo">`,
    );
    expect(namedHtml).not.toContain("task");

    // malformed org / key never reach the database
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
