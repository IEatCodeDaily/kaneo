import { beforeEach, describe, expect, it } from "vitest";
import { createFetch } from "../../../apps/api/src/app-fetch";
import { createApp } from "../../../apps/api/src/index";
import { mockAuthenticatedSession } from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * K8 — the CORS wrapper, through the real app. No hono imports: real requests,
 * real header names and values. The pins lock what a later extraction must keep:
 * the trusted origin is echoed with credentials, unknown origins get nothing to
 * read, error responses keep the headers, Vary is appended (not replaced) and
 * multiple Set-Cookie values survive.
 *
 * The teams routes are asserted here too (same default-env app): when Teams is
 * not configured the routes do not exist.
 */

const trusted = "http://localhost:5173";
const evil = "http://evil.example";
const expectedExpose =
  "electric-handle,electric-offset,electric-cursor,electric-schema";

beforeEach(async () => {
  await resetTestDatabase();
});

describe("CORS (K8)", () => {
  it("echoes the trusted origin with credentials on simple requests", async () => {
    const { app } = createApp();
    const res = await app.request("/api/health", {
      headers: { Origin: trusted },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(trusted);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("access-control-expose-headers")).toBe(
      expectedExpose,
    );
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("gives an untrusted origin nothing to read", async () => {
    const { app } = createApp();
    const res = await app.request("/api/health", { headers: { Origin: evil } });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers preflights from the trusted origin and stays silent for others", async () => {
    const { app } = createApp();
    const ok = await app.request("/api/health", {
      method: "OPTIONS",
      headers: {
        Origin: trusted,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(trusted);
    expect(ok.headers.get("access-control-allow-credentials")).toBe("true");
    expect(ok.headers.get("access-control-allow-methods")).toBe(
      "GET,HEAD,PUT,POST,DELETE,PATCH",
    );
    expect(ok.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(ok.headers.get("vary")).toBe(
      "Origin, Access-Control-Request-Headers",
    );

    const refused = await app.request("/api/health", {
      method: "OPTIONS",
      headers: {
        Origin: evil,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(refused.status).toBe(204);
    expect(refused.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("keeps the headers on error responses", async () => {
    const { app } = createApp();
    // 401 from the auth middleware
    const unauthorized = await app.request("/api/board", {
      headers: { Origin: trusted },
    });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get("access-control-allow-origin")).toBe(
      trusted,
    );
    expect(unauthorized.headers.get("access-control-allow-credentials")).toBe(
      "true",
    );

    // 404 from the router
    const notFound = await app.request("/definitely-not-here", {
      headers: { Origin: trusted },
    });
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get("access-control-allow-origin")).toBe(trusted);

    // A thrown error is answered inside the CORS wrapper, so the headers
    // survive the 500 too (the catch must stay inside the CORS step).
    const throwing = createFetch(async () => {
      throw new Error("cors error path");
    });
    const failed = await throwing(
      new Request("http://localhost/api/board", {
        headers: { Origin: trusted },
      }),
    );
    expect(failed.status).toBe(500);
    expect(failed.headers.get("access-control-allow-origin")).toBe(trusted);
    expect(failed.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("appends Vary instead of replacing it and keeps Set-Cookie values distinct", async () => {
    // A response that already sets Vary and two cookies: the wrapper must
    // append to Vary and must not collapse the two Set-Cookie values.
    const inner = new Response("ok", {
      headers: [
        ["Vary", "Accept-Encoding"],
        ["Set-Cookie", "one=1"],
        ["Set-Cookie", "two=2"],
      ],
    });
    const fetch = createFetch(async () => inner);
    const res = await fetch(
      new Request("http://localhost/x", { headers: { Origin: trusted } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("vary")).toBe("Accept-Encoding, Origin");
    expect(res.headers.getSetCookie()).toEqual(["one=1", "two=2"]);
  });
});

describe("CORS with nothing configured", () => {
  it("refuses in production and reflects in development", async () => {
    const saved = {
      client: process.env.KANEO_CLIENT_URL,
      origins: process.env.CORS_ORIGINS,
      nodeEnv: process.env.NODE_ENV,
    };
    try {
      delete process.env.KANEO_CLIENT_URL;
      delete process.env.CORS_ORIGINS;

      // production: no origin is allowed
      process.env.NODE_ENV = "production";
      const prod = createApp();
      const prodRes = await prod.app.request("/api/health", {
        headers: { Origin: evil },
      });
      expect(prodRes.status).toBe(200);
      expect(prodRes.headers.get("access-control-allow-origin")).toBeNull();

      // development: the request origin is reflected
      process.env.NODE_ENV = "development";
      const dev = createApp();
      const devRes = await dev.app.request("/api/health", {
        headers: { Origin: evil },
      });
      expect(devRes.status).toBe(200);
      expect(devRes.headers.get("access-control-allow-origin")).toBe(evil);
    } finally {
      if (saved.client === undefined) delete process.env.KANEO_CLIENT_URL;
      else process.env.KANEO_CLIENT_URL = saved.client;
      if (saved.origins === undefined) delete process.env.CORS_ORIGINS;
      else process.env.CORS_ORIGINS = saved.origins;
      if (saved.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = saved.nodeEnv;
    }
  });
});

describe("teams endpoints when Teams is not configured", () => {
  it("does not expose them: the anonymous preview is gone", async () => {
    const { app } = createApp();
    // When Teams is configured, GET /api/teams/link-preview is a pre-auth,
    // anonymous route (see cross-site-and-teams.test.ts). Unconfigured, it
    // falls through to the API auth middleware, which answers 401 for
    // anonymous requests to unknown API paths.
    const preview = await app.request(
      "/api/teams/link-preview?org=acme&key=abc-1",
    );
    expect(preview.status).toBe(401);
    const messages = await app.request("/api/teams/messages", {
      method: "POST",
    });
    expect(messages.status).toBe(401);

    // Clear global auth: a registered messages handler would still return 401.
    const member = await createOrganizationMember();
    mockAuthenticatedSession(member.user);
    expect(
      (await app.request(`/api/board?organizationId=${member.organization.id}`))
        .status,
    ).toBe(200);
    expect(
      (await app.request("/api/teams/link-preview?org=acme&key=abc-1")).status,
    ).toBe(404);
    expect(
      (await app.request("/api/teams/messages", { method: "POST" })).status,
    ).toBe(404);
  });
});
