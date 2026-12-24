import { beforeEach, describe, expect, it } from "vitest";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";
import { effectFace } from "./harness";

/**
 * F2-final wave A3d wire contract (KFL-438, D1 evidence conversion): user
 * avatar (2 routes, user-scoped, no org middleware). Every case states its
 * expected answer itself — explicit status, body and the x-kaneo-face /
 * content-type headers.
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

  it("avatar: save returns a URL; save twice replaces; delete clears", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const init = jsonInit("PUT", { contentType: "image/png", data: PNG });

    // PUT /avatar
    mockAuthenticatedSession(member.user);
    const effectSave = await effectFace("/api/user/avatar", init);
    const effectSaveText = await effectSave.text();
    expect(effectSave.status).toBe(200);
    expect(effectSave.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectSave.headers.get("content-type")).toBe("application/json");
    const saved = JSON.parse(effectSaveText) as {
      id: string;
      url: string;
      size: number;
    };
    expect(Object.keys(saved).sort()).toEqual(["id", "size", "url"]);
    expect(typeof saved.id).toBe("string");
    // The url is the app-relative avatar route (no storage path leaks
    // in the test env).
    expect(saved.url).toContain("/api/user/avatar/");
    expect(saved.size).toBe(70);

    // Re-save (replace)
    mockAuthenticatedSession(member.user);
    const effectResave = await effectFace("/api/user/avatar", init);
    const effectResaveText = await effectResave.text();
    expect(effectResave.status).toBe(200);
    expect(effectResave.headers.get("x-kaneo-face")).toBe("effect");
    const resaved = JSON.parse(effectResaveText) as {
      id: string;
      url: string;
      size: number;
    };
    expect(Object.keys(resaved).sort()).toEqual(["id", "size", "url"]);
    expect(resaved.size).toBe(70);

    // DELETE /avatar
    mockAuthenticatedSession(member.user);
    const effectDelete = await effectFace("/api/user/avatar", {
      method: "DELETE",
    });
    const effectDeleteText = await effectDelete.text();
    expect(effectDelete.status).toBe(200);
    expect(effectDelete.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectDeleteText).toBe('{"deleted":true}');
  });

  it("avatar: an invalid contentType is the same face", async () => {
    const member = await createOrganizationMember({ role: "admin" });
    const { mockAuthenticatedSession } = await import("../helpers/auth");
    const init = jsonInit("PUT", { contentType: "image/gif", data: PNG });
    mockAuthenticatedSession(member.user);
    const effect = await effectFace("/api/user/avatar", init);
    const effectText = await effect.text();
    expect(effect.status).toBe(400);
    expect(effect.headers.get("x-kaneo-face")).toBe("effect");
    expect(effectText).toBe(
      "Unsupported image type. Upload a PNG, JPEG, or WebP image.",
    );
  });
});
