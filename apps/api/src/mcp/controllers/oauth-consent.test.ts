import { beforeEach, describe, expect, it, vi } from "vitest";
import { runRoute } from "../../effect/route";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  publishEvent: vi.fn(),
}));

vi.mock("../../auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("../../events", () => ({
  publishEvent: mocks.publishEvent,
}));

import {
  beginMcpAuthorization,
  decideMcpAuthorizationRequestEffect,
  getMcpAuthorizationRequest,
  registerMcpClient,
} from "./oauth-consent";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      getResponse?: () => Response;
      message?: string;
    }) => error,
  );

const errorBodyOf = async (
  error: {
    getResponse?: () => Response;
  } | null,
) => {
  const json = (await error?.getResponse?.().json()) as { error?: string };
  return json?.error;
};

const trustedOrigin = "http://localhost:5173";

const setupApprovedFlow = () => {
  const clientId = registerMcpClient({
    redirect_uris: ["http://app/callback"],
    client_name: "Test client",
  }).client_id;
  const requestId = createRequest(clientId);
  return { clientId, requestId };
};

const createRequest = (clientId: string) => {
  // beginMcpAuthorization validates the client + redirect and stores the
  // request; we only need its request_id.
  const redirect = beginMcpAuthorization({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "http://app/callback",
    code_challenge: "challenge",
    code_challenge_method: "S256",
    state: "xyz",
  });
  return new URL(redirect).searchParams.get("request_id") as string;
};

describe("mcp oauth consent parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({
      user: { id: "user-1" },
    });
    mocks.publishEvent.mockResolvedValue(undefined);
  });

  it("registers a public client with OAuth defaults", () => {
    const client = registerMcpClient({
      redirect_uris: ["http://app/callback"],
      client_name: "Test client",
    });
    expect(client.client_id).toBeTruthy();
    expect(client.redirect_uris).toEqual(["http://app/callback"]);
    expect(client.client_name).toBe("Test client");
    expect(client.token_endpoint_auth_method).toBe("none");
    expect(client.grant_types).toEqual(["authorization_code"]);
    expect(client.response_types).toEqual(["code"]);
  });

  it("rejects unknown clients and unregistered redirects", async () => {
    const error = await failureOf(async () =>
      beginMcpAuthorization({
        response_type: "code",
        client_id: "unknown",
        redirect_uri: "http://app/callback",
        code_challenge: "challenge",
        code_challenge_method: "S256",
      }),
    );
    expect(error?.status).toBe(400);
    expect(await errorBodyOf(error)).toBe("invalid_client");

    const client = registerMcpClient({
      redirect_uris: ["http://app/callback"],
    });
    const badRedirect = await failureOf(async () =>
      beginMcpAuthorization({
        response_type: "code",
        client_id: client.client_id,
        redirect_uri: "http://evil/callback",
        code_challenge: "challenge",
        code_challenge_method: "S256",
      }),
    );
    expect(badRedirect?.status).toBe(400);
    expect(await errorBodyOf(badRedirect)).toBe("invalid_redirect_uri");
  });

  it("begins an authorization request against the consent page", () => {
    const client = registerMcpClient({
      redirect_uris: ["http://app/callback"],
    });
    const redirect = beginMcpAuthorization({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: "http://app/callback",
      code_challenge: "challenge",
      code_challenge_method: "S256",
      state: "xyz",
    });
    const url = new URL(redirect);
    expect(url.pathname).toBe("/mcp/authorize");
    expect(url.searchParams.get("request_id")).toBeTruthy();
    expect(url.searchParams.get("state")).toBeNull();
  });

  it("404s unknown consent requests without leaking existence", async () => {
    const error = await failureOf(async () =>
      getMcpAuthorizationRequest("nope"),
    );
    expect(error?.status).toBe(404);
    expect(await errorBodyOf(error)).toBe("invalid_or_expired_request");
  });

  it("surfaces consent request details for a live request", () => {
    const { requestId } = setupApprovedFlow();
    expect(getMcpAuthorizationRequest(requestId)).toEqual({
      client_name: "Test client",
      redirect_uri: "http://app/callback",
    });
  });

  it("rejects consent decisions from untrusted origins", async () => {
    const { requestId } = setupApprovedFlow();
    const error = await failureOf(() =>
      runRoute(
        decideMcpAuthorizationRequestEffect({
          requestId,
          decision: { approved: true },
          headers: new Headers(),
          origin: "http://evil.example",
        }),
      ),
    );
    expect(error?.status).toBe(403);
    expect(await errorBodyOf(error)).toBe("invalid_origin");
  });

  it("401s when the consent session is missing", async () => {
    mocks.getSession.mockResolvedValue(null);
    const { requestId } = setupApprovedFlow();
    const error = await failureOf(() =>
      runRoute(
        decideMcpAuthorizationRequestEffect({
          requestId,
          decision: { approved: true },
          headers: new Headers(),
          origin: trustedOrigin,
        }),
      ),
    );
    expect(error?.status).toBe(401);
    expect(await errorBodyOf(error)).toBe("unauthorized");
  });

  it("404s decisions for unknown or expired requests", async () => {
    const error = await failureOf(() =>
      runRoute(
        decideMcpAuthorizationRequestEffect({
          requestId: "nope",
          decision: { approved: true },
          headers: new Headers(),
          origin: trustedOrigin,
        }),
      ),
    );
    expect(error?.status).toBe(404);
    expect(await errorBodyOf(error)).toBe("invalid_or_expired_request");
  });

  it("redirects with access_denied when consent is declined", async () => {
    const { requestId } = setupApprovedFlow();
    const redirect = await runRoute(
      decideMcpAuthorizationRequestEffect({
        requestId,
        decision: { approved: false },
        headers: new Headers(),
        origin: trustedOrigin,
      }),
    );
    const url = new URL(redirect);
    expect(url.origin).toBe("http://app");
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("xyz");
    expect(mocks.publishEvent).not.toHaveBeenCalled();
  });

  it("issues an auth code and publishes the consent event", async () => {
    const { requestId } = setupApprovedFlow();
    const redirect = await runRoute(
      decideMcpAuthorizationRequestEffect({
        requestId,
        decision: { approved: true },
        headers: new Headers(),
        origin: trustedOrigin,
      }),
    );
    const url = new URL(redirect);
    expect(url.searchParams.get("code")).toBeTruthy();
    expect(url.searchParams.get("state")).toBe("xyz");
    expect(mocks.publishEvent).toHaveBeenCalledWith(
      "mcp.authorization_code_issued",
      expect.objectContaining({
        userId: "user-1",
        redirectUri: "http://app/callback",
      }),
    );
  });
});
