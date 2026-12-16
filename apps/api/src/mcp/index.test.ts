import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  verifyApiKey: vi.fn(),
}));

vi.mock("../auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

vi.mock("../tools", () => ({
  registerMcpTools: vi.fn(),
}));

vi.mock("../utils/verify-api-key", () => ({
  verifyApiKey: mocks.verifyApiKey,
  verifyApiKeyEffect: (key: string) =>
    Effect.promise(() => Promise.resolve(mocks.verifyApiKey(key))),
}));

import { validateBearerToken } from "./index";

const requestWith = (headers: Record<string, string>) =>
  new Request("http://api.local/api/mcp", { headers });

describe("mcp bearer resolution parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyApiKey.mockResolvedValue(null);
    mocks.getSession.mockResolvedValue(null);
  });

  it("resolves an agent API key from the Authorization header", async () => {
    mocks.verifyApiKey.mockResolvedValue({
      valid: true,
      key: { userId: "agent-1" },
    });
    const result = await validateBearerToken(
      requestWith({ authorization: "Bearer kaneo_agent_abc" }),
    );
    expect(result).toEqual({ userId: "agent-1", token: "kaneo_agent_abc" });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("resolves an agent API key from the x-api-key header", async () => {
    mocks.verifyApiKey.mockResolvedValue({
      valid: true,
      key: { userId: "agent-2" },
    });
    const result = await validateBearerToken(
      requestWith({ "x-api-key": "kaneo_agent_xyz" }),
    );
    expect(result).toEqual({ userId: "agent-2", token: "kaneo_agent_xyz" });
  });

  it("falls back to the session path when no key resolves", async () => {
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    const result = await validateBearerToken(
      requestWith({ authorization: "Bearer session-token" }),
    );
    expect(result).toEqual({ userId: "user-1", token: "session-token" });
    expect(mocks.verifyApiKey).toHaveBeenCalledTimes(1);
  });

  it("returns null without any credential", async () => {
    expect(await validateBearerToken(requestWith({}))).toBeNull();
  });

  it("returns null for an invalid bearer session", async () => {
    expect(
      await validateBearerToken(
        requestWith({ authorization: "Bearer bad-token" }),
      ),
    ).toBeNull();
  });

  it("ignores a non-Bearer authorization header", async () => {
    mocks.verifyApiKey.mockResolvedValue({
      valid: true,
      key: { userId: "agent-3" },
    });
    const result = await validateBearerToken(
      requestWith({ authorization: "Basic zzz" }),
    );
    expect(result).toBeNull();
    expect(mocks.verifyApiKey).not.toHaveBeenCalled();
  });
});
