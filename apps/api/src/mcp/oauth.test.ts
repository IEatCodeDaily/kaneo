import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: () => state.get(),
  };
});

import {
  consumeAuthorizationRequest,
  createAuthCode,
  createAuthorizationRequest,
  exchangeCode,
  getAuthorizationRequest,
  getClient,
  registerClient,
} from "./oauth";

const challengeFor = (verifier: string) =>
  createHash("sha256").update(verifier).digest("base64url");

describe("mcp oauth parity", () => {
  beforeEach(() => {
    state.set(fakeDb({}));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("registers and resolves clients", () => {
    const client = registerClient({
      redirectUris: ["http://app/callback"],
      clientName: "Test client",
    });
    expect(getClient(client.clientId)).toEqual(client);
    expect(client.redirectUris).toEqual(["http://app/callback"]);
    expect(getClient("unknown")).toBeUndefined();
  });

  it("stores authorization requests and consumes them once", () => {
    const requestId = createAuthorizationRequest({
      clientId: "client-1",
      codeChallenge: "challenge",
      redirectUri: "http://app/callback",
      state: "xyz",
    });
    expect(getAuthorizationRequest(requestId)?.clientId).toBe("client-1");
    expect(consumeAuthorizationRequest(requestId)?.state).toBe("xyz");
    expect(getAuthorizationRequest(requestId)).toBeUndefined();
    expect(consumeAuthorizationRequest(requestId)).toBeUndefined();
  });

  it("expires authorization requests past their window", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const requestId = createAuthorizationRequest({
      clientId: "client-1",
      codeChallenge: "challenge",
      redirectUri: "http://app/callback",
    });
    vi.setSystemTime(new Date("2026-01-01T00:11:00Z"));
    expect(getAuthorizationRequest(requestId)).toBeUndefined();
  });

  it("exchanges a code for a session token under valid PKCE", async () => {
    const verifier = "test-verifier";
    const code = createAuthCode({
      clientId: "client-1",
      userId: "user-1",
      codeChallenge: challengeFor(verifier),
      redirectUri: "http://app/callback",
    });
    const result = await exchangeCode(
      code,
      "client-1",
      verifier,
      "http://app/callback",
    );
    expect(result).not.toBeNull();
    expect(result?.expiresIn).toBe(30 * 24 * 60 * 60);
    expect(result?.accessToken).toBeTruthy();
  });

  it("rejects an unknown code", async () => {
    expect(
      await exchangeCode("nope", "client-1", "v", "http://app/callback"),
    ).toBeNull();
  });

  it("rejects a mismatched client or redirect or verifier", async () => {
    const verifier = "test-verifier";
    const code = createAuthCode({
      clientId: "client-1",
      userId: "user-1",
      codeChallenge: challengeFor(verifier),
      redirectUri: "http://app/callback",
    });
    expect(
      await exchangeCode(code, "client-2", verifier, "http://app/callback"),
    ).toBeNull();
    expect(
      await exchangeCode(code, "client-1", verifier, "http://other/callback"),
    ).toBeNull();
    expect(
      await exchangeCode(code, "client-1", "wrong", "http://app/callback"),
    ).toBeNull();
  });

  it("consumes the code on exchange and rejects replay", async () => {
    const verifier = "test-verifier";
    const code = createAuthCode({
      clientId: "client-1",
      userId: "user-1",
      codeChallenge: challengeFor(verifier),
      redirectUri: "http://app/callback",
    });
    await exchangeCode(code, "client-1", verifier, "http://app/callback");
    expect(
      await exchangeCode(code, "client-1", verifier, "http://app/callback"),
    ).toBeNull();
  });

  it("rejects an expired code", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const verifier = "test-verifier";
    const code = createAuthCode({
      clientId: "client-1",
      userId: "user-1",
      codeChallenge: challengeFor(verifier),
      redirectUri: "http://app/callback",
    });
    vi.setSystemTime(new Date("2026-01-01T00:06:00Z"));
    expect(
      await exchangeCode(code, "client-1", verifier, "http://app/callback"),
    ).toBeNull();
  });
});
