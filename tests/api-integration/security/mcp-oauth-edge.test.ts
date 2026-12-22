import { createHash, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../apps/api/src/index";
import {
  mockAnonymousSession,
  mockAuthenticatedSession,
} from "../helpers/auth";
import { resetTestDatabase } from "../helpers/database";
import { createOrganizationMember } from "../helpers/fixtures";

/**
 * K4f + plan-review additions — the MCP client-facing OAuth surface, driven
 * through the real app (createApp()), not the MCP router alone:
 *
 *  - dynamic client registration: valid input works; a remote http:// redirect
 *    is refused (loopback http, https: and app schemes are the only http(s)
 *    shapes allowed), dangerous schemes are refused, malformed and duplicated
 *    JSON input answers as it does today;
 *  - /api/mcp/authorize: valid input redirects to the consent page; unknown
 *    clients, unregistered redirect URIs and wrong response_type / PKCE
 *    parameters are refused before anything is issued;
 *  - consent (GET + POST): anonymous is 401, a cross-site origin is 403, a
 *    non-boolean or missing `approved` is 400, and approving issues a code
 *    bound to the registered redirect URI + state;
 *  - /api/mcp/token: a full PKCE exchange works, a wrong or missing verifier
 *    and a wrong grant type are refused;
 *  - a second user's bearer on the first user's MCP session id is refused.
 *
 * The sync/permission behaviour behind the tools is out of scope here; these
 * pins only lock the OAuth edge so the C1/C2 extraction cannot loosen it.
 */

const clientOrigin = "http://localhost:5173";
const redirectUri = "http://localhost:9999/cb";
const json = { "content-type": "application/json" };
const jsonOrigin = { ...json, Origin: clientOrigin };

async function readJson(res: Response) {
  return (await res.json()) as Record<string, unknown>;
}

async function registerClient(body: unknown) {
  const { app } = createApp();
  const res = await app.request("/api/mcp/register", {
    method: "POST",
    headers: json,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { res, body: await readJson(res) };
}

async function beginAuthorization(
  overrides: Record<string, string | undefined>,
) {
  const { app } = createApp();
  const params: Record<string, string> = {
    response_type: "code",
    client_id: String(overrides.client_id),
    redirect_uri: overrides.redirect_uri ?? redirectUri,
    code_challenge: overrides.code_challenge ?? "challenge-abc",
    code_challenge_method: "S256",
    state: "xyz",
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete params[key];
    else params[key] = value;
  }
  const res = await app.request(
    `/api/mcp/authorize?${new URLSearchParams(params).toString()}`,
  );
  return { res, location: res.headers.get("location") };
}

function pkce() {
  const verifier = `verifier-${randomUUID()}`;
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

/** Full happy path up to an issued authorization code, for token tests. */
async function issueCode() {
  const { app } = createApp();
  const { body: client } = await registerClient({
    redirect_uris: [redirectUri],
    client_name: "Token client",
  });
  const { verifier, challenge } = pkce();
  const auth = await app.request(
    `/api/mcp/authorize?${new URLSearchParams({
      response_type: "code",
      client_id: String(client.client_id),
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: "st-1",
    }).toString()}`,
  );
  const requestId = new URL(
    auth.headers.get("location") ?? "",
  ).searchParams.get("request_id") as string;
  const member = await createOrganizationMember({ role: "owner" });
  mockAuthenticatedSession(member.user);
  const decision = await app.request(
    `/api/mcp/authorize/request/${requestId}`,
    {
      method: "POST",
      headers: jsonOrigin,
      body: JSON.stringify({ approved: true }),
    },
  );
  expect(decision.status).toBe(200);
  const { redirect } = (await readJson(decision)) as { redirect: string };
  const target = new URL(redirect);
  const code = target.searchParams.get("code") ?? "";
  expect(code).toBeTruthy();
  expect(target.searchParams.getAll("state")).toEqual(["st-1"]);
  target.search = "";
  expect(target.href).toBe(redirectUri);
  return {
    app,
    clientId: String(client.client_id),
    verifier,
    code,
  };
}

describe("MCP OAuth edge (K4f, plan review #1)", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("registers a client and refuses malformed or dangerous input", async () => {
    const { res, body } = await registerClient({
      redirect_uris: [redirectUri],
      client_name: "Probe",
    });
    expect(res.status).toBe(200);
    expect(String(body.client_id)).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.redirect_uris).toEqual([redirectUri]);

    // malformed: missing and empty redirect_uris
    for (const bad of [{}, { redirect_uris: [] }]) {
      const rejected = await registerClient(bad);
      expect(rejected.res.status).toBe(400);
    }

    // redirect restrictions: remote http, javascript:, and credentials in URL
    for (const uri of [
      "http://evil.example/cb",
      "javascript:alert(1)",
      "data:text/html,x",
      "http://user:pass@localhost:9999/cb",
      "http://localhost:9999/cb#frag",
    ]) {
      const rejected = await registerClient({ redirect_uris: [uri] });
      expect(rejected.res.status).toBe(400);
    }

    // controls: https and an app scheme are accepted anywhere, http only on loopback
    for (const uri of ["https://app.example.com/cb", "myapp://cb"]) {
      const ok = await registerClient({ redirect_uris: [uri] });
      expect(ok.res.status).toBe(200);
    }

    // duplicated JSON keys: the last value wins and is validated like any other
    const dup = await registerClient(
      '{"redirect_uris":["http://localhost:9999/cb"],"redirect_uris":[]}',
    );
    expect(dup.res.status).toBe(400);

    // only the "none" auth method is supported
    const badMethod = await registerClient({
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "client_secret_basic",
    });
    expect(badMethod.res.status).toBe(400);
  });

  it("begins authorization only for a known client and registered redirect", async () => {
    const { body: client } = await registerClient({
      redirect_uris: [redirectUri],
    });
    const clientId = String(client.client_id);

    const ok = await beginAuthorization({ client_id: clientId });
    expect(ok.res.status).toBe(302);
    expect(ok.location).toMatch(
      /^http:\/\/localhost:5173\/mcp\/authorize\?request_id=/,
    );

    // unknown client
    const unknown = await beginAuthorization({ client_id: "nope" });
    expect(unknown.res.status).toBe(400);
    expect(await readJson(unknown.res)).toEqual({ error: "invalid_client" });

    // schema-valid but unregistered redirect URI
    const unregistered = await beginAuthorization({
      client_id: clientId,
      redirect_uri: "https://evil.example/cb",
    });
    expect(unregistered.res.status).toBe(400);
    expect(await readJson(unregistered.res)).toEqual({
      error: "invalid_redirect_uri",
    });

    // wrong response_type, missing code_challenge, plain PKCE
    for (const overrides of [
      { client_id: clientId, response_type: "token" },
      { client_id: clientId, code_challenge: undefined },
      { client_id: clientId, code_challenge_method: "plain" },
    ]) {
      const refused = await beginAuthorization(
        overrides as Record<string, string | undefined>,
      );
      expect(refused.res.status).toBe(400);
    }

    // duplicated query parameters are refused, in either order
    const { app } = createApp();
    for (const query of [
      `response_type=code&response_type=token&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=c&code_challenge_method=S256`,
      `response_type=token&response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=c&code_challenge_method=S256`,
    ]) {
      const res = await app.request(`/api/mcp/authorize?${query}`);
      expect(res.status).toBe(400);
    }
  });

  it("shows consent only for a live request and gates the decision", async () => {
    const { app } = createApp();
    const { body: client } = await registerClient({
      redirect_uris: [redirectUri],
      client_name: "Consent client",
    });
    const auth = await app.request(
      `/api/mcp/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: String(client.client_id),
        redirect_uri: redirectUri,
        code_challenge: "challenge-abc",
        code_challenge_method: "S256",
        state: "xyz",
      }).toString()}`,
    );
    const requestId = new URL(
      auth.headers.get("location") ?? "",
    ).searchParams.get("request_id") as string;

    // unknown request
    const unknown = await app.request("/api/mcp/authorize/request/nope");
    expect(unknown.status).toBe(404);
    expect(await readJson(unknown)).toEqual({
      error: "invalid_or_expired_request",
    });

    // live request shows only client-facing details
    const details = await app.request(
      `/api/mcp/authorize/request/${requestId}`,
    );
    expect(details.status).toBe(200);
    expect(await readJson(details)).toEqual({
      client_name: "Consent client",
      redirect_uri: redirectUri,
    });

    // anonymous decision
    mockAnonymousSession();
    const anon = await app.request(`/api/mcp/authorize/request/${requestId}`, {
      method: "POST",
      headers: jsonOrigin,
      body: JSON.stringify({ approved: true }),
    });
    expect(anon.status).toBe(401);
    expect(await readJson(anon)).toEqual({ error: "unauthorized" });

    // cross-site and missing origins
    const member = await createOrganizationMember({ role: "owner" });
    mockAuthenticatedSession(member.user);
    for (const headers of [
      json, // no Origin at all
      { ...json, Origin: "http://evil.example" },
    ]) {
      const refused = await app.request(
        `/api/mcp/authorize/request/${requestId}`,
        { method: "POST", headers, body: JSON.stringify({ approved: true }) },
      );
      expect(refused.status).toBe(403);
      expect(await readJson(refused)).toEqual({ error: "invalid_origin" });
    }

    // non-boolean, missing and null approval
    for (const body of ['{"approved":"true"}', "{}", '{"approved":null}']) {
      const invalid = await app.request(
        `/api/mcp/authorize/request/${requestId}`,
        { method: "POST", headers: jsonOrigin, body },
      );
      expect(invalid.status).toBe(400);
    }

    // denial redirects back with access_denied and consumes the request
    const deny = await app.request(`/api/mcp/authorize/request/${requestId}`, {
      method: "POST",
      headers: jsonOrigin,
      body: JSON.stringify({ approved: false }),
    });
    expect(deny.status).toBe(200);
    expect(await readJson(deny)).toEqual({
      redirect: `${redirectUri}?error=access_denied&state=xyz`,
    });
    const replay = await app.request(
      `/api/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: jsonOrigin,
        body: JSON.stringify({ approved: true }),
      },
    );
    expect(replay.status).toBe(404);
  });

  it("consumes a duplicate approval ending in denial without issuing a code", async () => {
    const { app } = createApp();
    const { body: client } = await registerClient({
      redirect_uris: [redirectUri],
    });
    const { challenge } = pkce();
    const auth = await app.request(
      `/api/mcp/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: String(client.client_id),
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "st-approve",
      }).toString()}`,
    );
    const requestId = new URL(
      auth.headers.get("location") ?? "",
    ).searchParams.get("request_id") as string;
    const member = await createOrganizationMember({ role: "owner" });
    mockAuthenticatedSession(member.user);

    // duplicated `approved` keys: the last value wins (false here) and the
    // request is consumed exactly like an explicit denial
    const dup = await app.request(`/api/mcp/authorize/request/${requestId}`, {
      method: "POST",
      headers: jsonOrigin,
      body: '{"approved":true,"approved":false}',
    });
    expect(dup.status).toBe(200);
    expect(await readJson(dup)).toEqual({
      redirect: `${redirectUri}?error=access_denied&state=st-approve`,
    });
    const afterDup = await app.request(
      `/api/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: jsonOrigin,
        body: JSON.stringify({ approved: true }),
      },
    );
    expect(afterDup.status).toBe(404);
  });

  it("binds each code to the issuing client and redirect", async () => {
    const { body: other } = await registerClient({
      redirect_uris: [redirectUri],
    });
    for (const mismatch of [
      { client_id: other.client_id },
      { redirect_uri: `${redirectUri}/other` },
    ]) {
      const { app, clientId, code, verifier } = await issueCode();
      const refused = await app.request("/api/mcp/token", {
        method: "POST",
        headers: json,
        body: JSON.stringify({
          grant_type: "authorization_code",
          code,
          client_id: clientId,
          code_verifier: verifier,
          redirect_uri: redirectUri,
          ...mismatch,
        }),
      });
      expect(refused.status).toBe(400);
      expect(await readJson(refused)).toEqual({ error: "invalid_grant" });
    }
  });

  it("approves to the registered redirect with state and exchanges the code once", async () => {
    const issued = await issueCode();
    const { app, clientId, verifier, code } = issued;

    const ok = await app.request("/api/mcp/token", {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      }),
    });
    expect(ok.status).toBe(200);
    const token = await readJson(ok);
    expect(token.token_type).toBe("bearer");
    expect(typeof token.access_token).toBe("string");
    expect(token.access_token).not.toBe(code);

    // a second exchange of the same code is refused (single use)
    const replay = await app.request("/api/mcp/token", {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      }),
    });
    expect(replay.status).toBe(400);
    expect(await readJson(replay)).toEqual({ error: "invalid_grant" });
  });

  it("refuses a token request with a wrong verifier, missing fields or wrong grant", async () => {
    // wrong verifier (fresh code, so the refusal is about the verifier)
    const wrong = await issueCode();
    const wrongRes = await wrong.app.request("/api/mcp/token", {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        grant_type: "authorization_code",
        code: wrong.code,
        client_id: wrong.clientId,
        code_verifier: "definitely-not-the-verifier",
        redirect_uri: redirectUri,
      }),
    });
    expect(wrongRes.status).toBe(400);
    expect(await readJson(wrongRes)).toEqual({ error: "invalid_grant" });

    // missing verifier
    const missing = await issueCode();
    const missingRes = await missing.app.request("/api/mcp/token", {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        grant_type: "authorization_code",
        code: missing.code,
        client_id: missing.clientId,
        redirect_uri: redirectUri,
      }),
    });
    expect(missingRes.status).toBe(400);
    expect(await readJson(missingRes)).toEqual({ error: "invalid_request" });

    // wrong grant type
    const grant = await issueCode();
    const grantRes = await grant.app.request("/api/mcp/token", {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        grant_type: "refresh_token",
        code: grant.code,
        client_id: grant.clientId,
        code_verifier: grant.verifier,
        redirect_uri: redirectUri,
      }),
    });
    expect(grantRes.status).toBe(400);
    expect(await readJson(grantRes)).toEqual({
      error: "unsupported_grant_type",
    });

    // form-encoded bodies are accepted for the happy path
    const form = await issueCode();
    const formRes = await form.app.request("/api/mcp/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: form.code,
        client_id: form.clientId,
        code_verifier: form.verifier,
        redirect_uri: redirectUri,
      }).toString(),
    });
    expect(formRes.status).toBe(200);
    expect((await readJson(formRes)).token_type).toBe("bearer");
  });

  it("refuses a second user's bearer on another user's MCP session (K4f)", async () => {
    const { app } = createApp();
    const signUp = async (prefix: string) => {
      const res = await app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: jsonOrigin,
        body: JSON.stringify({
          name: "MCP user",
          email: `${prefix}-${randomUUID()}@example.com`,
          password: "password-12345678",
        }),
      });
      expect(res.status).toBe(200);
      return (await readJson(res)) as { token: string };
    };
    const a = await signUp("a");
    const b = await signUp("b");

    const init = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "probe", version: "1" },
      },
    };
    const initRes = await app.request("/api/mcp", {
      method: "POST",
      headers: {
        ...json,
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${a.token}`,
      },
      body: JSON.stringify(init),
    });
    expect(initRes.status).toBe(200);
    const sessionId = initRes.headers.get("mcp-session-id") as string;
    expect(sessionId).toBeTruthy();

    // user B's credential cannot ride user A's session
    const stolen = await app.request("/api/mcp", {
      method: "POST",
      headers: {
        ...json,
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${b.token}`,
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    expect(stolen.status).toBe(404);
    expect(await readJson(stolen)).toEqual({ error: "Session not found" });

    // control: the owner still can
    const own = await app.request("/api/mcp", {
      method: "POST",
      headers: {
        ...json,
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${a.token}`,
        "mcp-session-id": sessionId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
    });
    expect(own.status).toBe(200);
  });
});
