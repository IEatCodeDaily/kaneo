import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// https API + ALLOW_EMBEDDING: mounts the cross-site cookie guard. Must be
// imported before any module of the app (they read env at module scope).
import "../security/cross-site-env";
import { bothFaces } from "../helpers/faces";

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
