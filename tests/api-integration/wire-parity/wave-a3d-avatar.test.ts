import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";
import { effectFace, honoFace } from "./harness";

/**
 * F2-final wave A3d wire parity (KFL-438): user avatar (2 routes,
 * user-scoped, no org middleware). The storage URL is per-face; the faces
 * compared are the status + response shape.
 */

// 1x1 PNG, base64.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

describe("API integration: F2-final wave A3d wire parity (user avatar)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("avatar: save returns a URL; save twice replaces; delete clears - both faces", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");

    // POST /avatar
    mockAuthenticatedSession(memberA.user);
    const honoSave = await honoFace(
      "/api/user/avatar",
      jsonInit("PUT", { contentType: "image/png", data: PNG }),
    );
    const honoSaveText = await honoSave.text();
    mockAuthenticatedSession(memberB.user);
    const effectSave = await effectFace(
      "/api/user/avatar",
      jsonInit("PUT", { contentType: "image/png", data: PNG }),
    );
    const effectSaveText = await effectSave.text();
    expect(effectSave.status).toBe(honoSave.status);
    expect(honoSave.status).toBe(200);
    expect(effectSave.headers.get("x-kaneo-face")).toBe("effect");
    // The response shape is {id, url, size}; the url is the app-relative
    // avatar route (no per-face storage path leaks in the test env).
    const savedKeys = Object.keys(JSON.parse(effectSaveText)).sort();
    expect(savedKeys).toEqual(Object.keys(JSON.parse(honoSaveText)).sort());
    expect(savedKeys).toEqual(["id", "size", "url"]);
    expect(JSON.parse(effectSaveText).url).toContain("/api/user/avatar/");
    expect(JSON.parse(effectSaveText).size).toBe(70);

    // Re-save (replace) keeps both faces green.
    mockAuthenticatedSession(memberA.user);
    const honoResave = await honoFace(
      "/api/user/avatar",
      jsonInit("PUT", { contentType: "image/png", data: PNG }),
    );
    expect(honoResave.status).toBe(200);
    mockAuthenticatedSession(memberB.user);
    const effectResave = await effectFace(
      "/api/user/avatar",
      jsonInit("PUT", { contentType: "image/png", data: PNG }),
    );
    expect(effectResave.status).toBe(200);
    expect(effectResave.headers.get("x-kaneo-face")).toBe("effect");

    // DELETE /avatar
    mockAuthenticatedSession(memberA.user);
    const honoDelete = await honoFace("/api/user/avatar", {
      method: "DELETE",
    });
    const honoDeleteText = await honoDelete.text();
    mockAuthenticatedSession(memberB.user);
    const effectDelete = await effectFace("/api/user/avatar", {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(honoDelete.status);
    expect(honoDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectDeleteText).toBe(honoDeleteText);
  });

  it("avatar: an invalid contentType is the same face on both", async () => {
    const memberA = await createOrganizationMember({ role: "admin" });
    const memberB = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    mockAuthenticatedSession(memberA.user);
    const hono = await honoFace(
      "/api/user/avatar",
      jsonInit("PUT", { contentType: "image/gif", data: PNG }),
    );
    const honoText = await hono.text();
    mockAuthenticatedSession(memberB.user);
    const effect = await effectFace(
      "/api/user/avatar",
      jsonInit("PUT", { contentType: "image/gif", data: PNG }),
    );
    const effectText = await effect.text();
    expect(effect.status).toBe(hono.status);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe(honoText);
  });
});
