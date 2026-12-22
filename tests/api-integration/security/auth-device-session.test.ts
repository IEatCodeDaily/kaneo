import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../apps/api/src/index";
import { resetTestDatabase } from "../helpers/database";

/**
 * Plan review #1 and #4 — /api/auth/device and /api/auth/get-session pins,
 * driven through the real app (createApp()), not a bare router:
 *
 *  - the repo's own GET /api/auth/device route (registered before the
 *    /auth/* Better Auth passthrough) redirects browser requests to the web
 *    app's device screen and forwards the user_code; API-shaped requests fall
 *    through to Better Auth and answer as they do today;
 *  - malformed (ui=2, non-boolean-ish values), missing and duplicated query
 *    input is refused as today;
 *  - the device code flow answers as today: a code is issued for a known
 *    client, an unknown or duplicated client_id is refused, approval needs a
 *    user code, and the device token needs its grant fields;
 *  - GET /api/auth/get-session answers null when anonymous and the signed-in
 *    user's session when a session cookie is present.
 *
 * The precedence matters for the Hono exit: if the /auth/* passthrough were to
 * swallow GET /api/auth/device, the ui redirect would disappear and CLI flows
 * would break — hence the strong 302 pins here.
 */

const origin = "http://localhost:5173";
const json = { "content-type": "application/json" };
const jsonOrigin = { ...json, Origin: origin };

async function readJson(res: Response) {
  return (await res.json()) as Record<string, unknown>;
}

async function signUpWithCookie(app: ReturnType<typeof createApp>["app"]) {
  const res = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: jsonOrigin,
    body: JSON.stringify({
      name: "Device user",
      email: `device-${randomUUID()}@example.com`,
      password: "password-12345678",
    }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  const { user } = (await res.json()) as {
    user: { id: string; email: string };
  };
  return { cookie, user };
}

describe("GET /api/auth/device (plan review #1, #4)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("redirects browser requests to the web app device screen", async () => {
    const { app } = createApp();

    // ui=1 forces the redirect
    const forced = await app.request("/api/auth/device?ui=1");
    expect(forced.status).toBe(302);
    expect(forced.headers.get("location")).toBe("http://localhost:5173/device");

    // the user_code rides along
    const withCode = await app.request(
      "/api/auth/device?ui=1&user_code=ABCD-1234",
    );
    expect(withCode.status).toBe(302);
    expect(withCode.headers.get("location")).toBe(
      "http://localhost:5173/device?user_code=ABCD-1234",
    );

    // a top-level document navigation redirects even without ui
    const navigation = await app.request("/api/auth/device", {
      headers: { "sec-fetch-dest": "document" },
    });
    expect(navigation.status).toBe(302);
    expect(navigation.headers.get("location")).toBe(
      "http://localhost:5173/device",
    );
  });

  it("answers non-browser requests through Better Auth as today", async () => {
    const { app } = createApp();

    // no user_code at all: Better Auth's own validation error
    const bare = await app.request("/api/auth/device");
    expect(bare.status).toBe(400);
    const bareBody = await readJson(bare);
    expect(bareBody.code).toBe("VALIDATION_ERROR");
    expect(String(bareBody.message)).toContain("user_code");

    // an unknown user_code
    const unknown = await app.request("/api/auth/device?user_code=NOPE-9999");
    expect(unknown.status).toBe(400);
    expect(await readJson(unknown)).toEqual({
      error: "invalid_request",
      error_description: "Invalid user code",
    });
  });

  it("refuses malformed, missing and duplicated input as today", async () => {
    const { app } = createApp();

    // ui is a picklist of exactly "1": the route's own validator answers,
    // not Better Auth's fallthrough (which reports the missing user_code)
    const malformed = await app.request("/api/auth/device?ui=2");
    expect(malformed.status).toBe(400);
    const malformedBody = await readJson(malformed);
    expect(malformedBody.code).not.toBe("VALIDATION_ERROR");
    expect(JSON.stringify(malformedBody)).toContain("ui");

    // duplicated ui values, in either order
    for (const query of ["ui=1&ui=2", "ui=2&ui=1"]) {
      const res = await app.request(`/api/auth/device?${query}`);
      expect(res.status).toBe(400);
    }

    // duplicated user_code values
    const dupCode = await app.request(
      "/api/auth/device?ui=1&user_code=A&user_code=B",
    );
    expect(dupCode.status).toBe(400);
  });
});

describe("device code flow (plan review #1)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("issues a code for a known client and refuses unknown or duplicated input", async () => {
    const { app } = createApp();
    const { cookie } = await signUpWithCookie(app);

    const ok = await app.request("/api/auth/device/code", {
      method: "POST",
      headers: { ...jsonOrigin, cookie },
      body: JSON.stringify({ client_id: "kaneo-cli" }),
    });
    expect(ok.status).toBe(200);
    const code = await readJson(ok);
    for (const key of [
      "device_code",
      "user_code",
      "verification_uri",
      "verification_uri_complete",
      "expires_in",
      "interval",
    ]) {
      expect(code[key]).toBeDefined();
    }

    // missing client_id: repo-side validation error
    const missing = await app.request("/api/auth/device/code", {
      method: "POST",
      headers: { ...jsonOrigin, cookie },
      body: "{}",
    });
    expect(missing.status).toBe(400);
    const missingBody = await readJson(missing);
    expect(missingBody.code).toBe("VALIDATION_ERROR");

    // duplicated JSON keys: the last value wins, so the unknown client is used
    const dup = await app.request("/api/auth/device/code", {
      method: "POST",
      headers: { ...jsonOrigin, cookie },
      body: '{"client_id":"kaneo-cli","client_id":"unknown"}',
    });
    expect(dup.status).toBe(400);
    expect(await readJson(dup)).toEqual({
      error: "invalid_client",
      error_description: "Invalid client ID",
    });

    // a signed-in user can claim the pending code
    const claim = await app.request(
      `/api/auth/device?user_code=${encodeURIComponent(String(code.user_code))}`,
      { headers: { cookie, Origin: origin } },
    );
    expect(claim.status).toBe(200);
    expect(await readJson(claim)).toEqual({
      user_code: code.user_code,
      status: "pending",
    });

    // approval requires the user code
    const approveMissing = await app.request("/api/auth/device/approve", {
      method: "POST",
      headers: { ...jsonOrigin, cookie },
      body: "{}",
    });
    expect(approveMissing.status).toBe(400);

    // approval with the code succeeds, and the device token then exchanges
    const approve = await app.request("/api/auth/device/approve", {
      method: "POST",
      headers: { ...jsonOrigin, cookie },
      body: JSON.stringify({ userCode: code.user_code }),
    });
    expect(approve.status).toBe(200);
    expect(await readJson(approve)).toEqual({ success: true });

    const token = await app.request("/api/auth/device/token", {
      method: "POST",
      headers: jsonOrigin,
      body: JSON.stringify({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: code.device_code,
        client_id: "kaneo-cli",
      }),
    });
    expect(token.status).toBe(200);
    const tokenBody = await readJson(token);
    expect(tokenBody.token_type).toBe("Bearer");
    expect(typeof tokenBody.access_token).toBe("string");

    // the token endpoint refuses a request with missing grant fields
    const empty = await app.request("/api/auth/device/token", {
      method: "POST",
      headers: jsonOrigin,
      body: "{}",
    });
    expect(empty.status).toBe(400);
    const emptyBody = await readJson(empty);
    expect(emptyBody.code).toBe("VALIDATION_ERROR");
    expect(String(emptyBody.message)).toContain("grant_type");
  });
});

describe("GET /api/auth/get-session (plan review #4)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("answers null when anonymous and the session when signed in", async () => {
    const { app } = createApp();

    const anonymous = await app.request("/api/auth/get-session", {
      headers: { Origin: origin },
    });
    expect(anonymous.status).toBe(200);
    expect(await readJson(anonymous)).toBeNull();

    const { cookie, user } = await signUpWithCookie(app);
    const signedIn = await app.request("/api/auth/get-session", {
      headers: { cookie, Origin: origin },
    });
    expect(signedIn.status).toBe(200);
    const body = await readJson(signedIn);
    expect(body.user).toMatchObject({ id: user.id, email: user.email });
    expect(body.session).toMatchObject({ userId: user.id });
  });
});
