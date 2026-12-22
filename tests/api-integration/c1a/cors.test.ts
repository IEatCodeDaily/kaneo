import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// https API + ALLOW_EMBEDDING: mounts the cross-site cookie guard. Must be
// imported before any module of the app (they read env at module scope).
import "../security/cross-site-env";
import { eq } from "drizzle-orm";
import db, { schema } from "../../../apps/api/src/database";
import { createLegacyHonoApp } from "../../../apps/api/src/legacy-hono-app";
import { mockAuthenticatedSession } from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { bothFaces } from "../helpers/faces";
import {
  createBoardFixture,
  createOrganizationMember,
} from "../helpers/fixtures";

/**
 * C1a pin 6: CORS behaviour that holds today and must hold on the plain
 * fetch path: unconfigured development reflects any origin as `*`, an
 * untrusted origin gets `Vary: Origin` and no allow-origin header, the guard's
 * 403 still carries the CORS wrapper, and a refused preflight keeps the
 * credentials and expose headers.
 */

const evil = "http://evil.example";

describe("API integration: C1a pin 6 (CORS, both faces)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("no Origin with nothing configured reflects * in development", async () => {
    const client = process.env.KANEO_CLIENT_URL;
    const origins = process.env.CORS_ORIGINS;
    vi.stubEnv("KANEO_CLIENT_URL", "");
    vi.stubEnv("CORS_ORIGINS", "");
    try {
      for (const [name, face] of bothFaces()) {
        const res = await face("/api/health");
        expect(res.status, name).toBe(200);
        expect(res.headers.get("access-control-allow-origin"), name).toBe("*");
      }
    } finally {
      vi.stubEnv("KANEO_CLIENT_URL", client ?? "");
      vi.stubEnv("CORS_ORIGINS", origins ?? "");
    }
  });

  it("an untrusted origin gets Vary: Origin and no allow-origin header", async () => {
    for (const [name, face] of bothFaces()) {
      const res = await face("/api/health", { headers: { Origin: evil } });
      expect(res.status, name).toBe(200);
      expect(res.headers.get("access-control-allow-origin"), name).toBeNull();
      expect(res.headers.get("vary"), name).toBe("Origin");
    }
  });

  it("the guard's 403 carries Vary: Origin", async () => {
    for (const [name, face] of bothFaces()) {
      const res = await face("/api/health", {
        method: "POST",
        headers: { Origin: evil, "sec-fetch-site": "cross-site" },
      });
      expect(res.status, name).toBe(403);
      expect(await res.text(), name).toBe("Forbidden");
      expect(res.headers.get("vary"), name).toBe("Origin");
      expect(res.headers.get("access-control-allow-origin"), name).toBeNull();
    }
  });

  it("the guard refuses a valid write before anything is written", async () => {
    await resetTestDatabase();
    const { user, organization } = await createOrganizationMember({
      role: "owner",
    });
    mockAuthenticatedSession(user);
    for (const [name, face] of bothFaces()) {
      const { board } = await createBoardFixture({
        organizationId: organization.id,
      });
      const remove = (Origin: string) =>
        face(`/api/board/${board.id}`, {
          method: "DELETE",
          headers: { Origin, cookie: "better-auth.session_token=x" },
        });
      const rows = () =>
        db
          .select({ id: schema.boardTable.id })
          .from(schema.boardTable)
          .where(eq(schema.boardTable.id, board.id));

      expect((await remove(evil)).status, name).toBe(403);
      expect(await rows(), name).toHaveLength(1);
      expect((await remove("http://localhost:5173")).status, name).toBe(200);
      expect(await rows(), name).toHaveLength(0);
    }
  });

  // Hono serves production until C1b; delete this with the Hono composition.
  it("an unexpected error in the Hono app keeps the headers already set", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { app } = createLegacyHonoApp();
    app.get("/__boom", (c) => {
      c.header("Vary", "Accept-Encoding");
      c.header("Set-Cookie", "one=1", { append: true });
      c.header("Set-Cookie", "two=2", { append: true });
      throw new Error("boom");
    });
    const res = await app.request("/__boom", {
      headers: { Origin: "http://localhost:5173" },
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      message: "Internal Server Error",
      error: "boom",
    });
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:5173",
    );
    expect(res.headers.get("vary")).toBe("Accept-Encoding, Origin");
    expect(res.headers.getSetCookie()).toEqual(["one=1", "two=2"]);
  });

  it("a refused preflight keeps credentials and expose headers", async () => {
    for (const [name, face] of bothFaces()) {
      const res = await face("/api/health", {
        method: "OPTIONS",
        headers: {
          Origin: evil,
          "access-control-request-method": "POST",
        },
      });
      expect(res.status, name).toBe(204);
      expect(res.headers.get("access-control-allow-origin"), name).toBeNull();
      expect(res.headers.get("access-control-allow-credentials"), name).toBe(
        "true",
      );
      expect(res.headers.get("access-control-expose-headers"), name).toBe(
        "electric-handle,electric-offset,electric-cursor,electric-schema",
      );
      expect(res.headers.get("vary"), name).toBe("Origin");
    }
  });
});
