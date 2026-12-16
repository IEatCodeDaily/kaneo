import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../effect/test";

const state = vi.hoisted(() => {
  const holder = {
    db: {} as unknown,
    getSession: (() => Promise.resolve(null)) as () => Promise<unknown>,
    fetchImpl: (() =>
      Promise.resolve(new Response(null, { status: 204 }))) as unknown,
  };
  return {
    getDb: () => holder.db,
    setDb: (value: unknown) => {
      holder.db = value;
    },
    getSession: () => holder.getSession,
    setSession: (fn: () => Promise<unknown>) => {
      holder.getSession = fn;
    },
    setFetch: (fn: unknown) => {
      holder.fetchImpl = fn;
    },
    getFetch: () => holder.fetchImpl as () => Promise<Response>,
  };
});

vi.mock("../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.getDb();
    },
    getDatabase: state.getDb,
  };
});

vi.mock("../auth", () => ({
  auth: {
    api: {
      getSession: () => state.getSession()(),
    },
  },
}));

import {
  getUsableDelegatedToken,
  handleGitHubDelegationCallback,
  refreshGitHubDelegationGrant,
  revokeGitHubDelegationToken,
} from "./index";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const grant = (overrides: Record<string, unknown> = {}) => ({
  id: "g1",
  userId: "u1",
  providerId: "github-delegation",
  accessToken: "stale-token",
  refreshToken: "refresh-token",
  accessTokenExpiresAt: new Date(Date.now() + 60 * 1000), // inside the 5-min skew
  scope: "repo",
  ...overrides,
});

const fakeContext = (query: Record<string, string>) =>
  ({
    req: {
      query: (key: string) => query[key] ?? null,
      raw: new Request("https://kaneo.example/api/github-delegation/callback"),
    },
  }) as never;

const locationOf = async (query: Record<string, string>) => {
  const res = (await handleGitHubDelegationCallback(
    fakeContext(query),
  )) as Response;
  return res.headers.get("location") ?? "";
};

describe("github-delegation parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("KANEO_CLIENT_URL", "http://localhost:5173");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "oauth-client-id");
    vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "oauth-client-secret");
    state.setSession(() => Promise.resolve(null));
    state.setDb(fakeDb({}));
    state.setFetch(() => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal("fetch", (...args: unknown[]) =>
      (state.getFetch() as (...a: unknown[]) => Promise<Response>)(...args),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("getUsableDelegatedToken returns null without a grant", async () => {
    state.setDb(fakeDb({ selectQueue: [[]] }));
    expect(await getUsableDelegatedToken("u1")).toBeNull();
  });

  it("getUsableDelegatedToken returns the token while it is fresh", async () => {
    state.setDb(
      fakeDb({
        selectQueue: [
          [
            grant({
              accessToken: "fresh-token",
              accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
            }),
          ],
        ],
      }),
    );
    expect(await getUsableDelegatedToken("u1")).toBe("fresh-token");
  });

  it("getUsableDelegatedToken refreshes an expiring token and returns the new one", async () => {
    state.setDb(
      fakeDb({
        selectQueue: [[grant()], [grant()]],
        returningRows: [grant({ accessToken: "new-token", id: "g1" })],
      }),
    );
    state.setFetch(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ access_token: "new-token", expires_in: 3600 }),
          { status: 200 },
        ),
      ),
    );
    expect(await getUsableDelegatedToken("u1")).toBe("new-token");
  });

  it("getUsableDelegatedToken degrades to null when the refresh fails", async () => {
    state.setDb(
      fakeDb({
        selectQueue: [[grant()], [grant()]],
      }),
    );
    state.setFetch(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: "bad_refresh_token" }), {
          status: 400,
        }),
      ),
    );
    expect(await getUsableDelegatedToken("u1")).toBeNull();
  });

  it("refresh 409s when the grant has no refresh token", async () => {
    state.setDb(fakeDb({ selectQueue: [[grant({ refreshToken: null })]] }));
    const error = await failureOf(() => refreshGitHubDelegationGrant("u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe("This GitHub grant is not refreshable");
  });

  it("refresh 502s when GitHub rejects the exchange", async () => {
    state.setDb(fakeDb({ selectQueue: [[grant()]] }));
    state.setFetch(() => Promise.resolve(new Response("{}", { status: 400 })));
    const error = await failureOf(() => refreshGitHubDelegationGrant("u1"));
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("GitHub token refresh failed");
  });

  it("revoke 502s on an unexpected GitHub status", async () => {
    state.setFetch(() => Promise.resolve(new Response(null, { status: 500 })));
    const error = await failureOf(() =>
      revokeGitHubDelegationToken("some-token"),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(502);
    expect(error?.message).toBe("GitHub token revocation failed (500)");
  });

  it("revoke tolerates 204 and 404", async () => {
    state.setFetch(() => Promise.resolve(new Response(null, { status: 404 })));
    await expect(
      revokeGitHubDelegationToken("some-token"),
    ).resolves.toBeUndefined();
  });

  it("callback redirects denied when provider params are missing", async () => {
    const location = await locationOf({});
    expect(location).toContain("github-delegation=denied");
  });

  it("callback redirects failed when there is no session", async () => {
    state.setSession(() => Promise.resolve(null));
    const location = await locationOf({ state: "st", code: "cd" });
    expect(location).toContain("github-delegation=failed");
  });

  it("callback redirects failed when no pending state matches", async () => {
    state.setSession(() =>
      Promise.resolve({ user: { id: "u1" }, session: { id: "s1" } }),
    );
    state.setDb(fakeDb({ returningRows: [] }));
    const location = await locationOf({ state: "st", code: "cd" });
    expect(location).toContain("github-delegation=failed");
  });

  it("callback redirects connected after a successful exchange", async () => {
    state.setSession(() =>
      Promise.resolve({ user: { id: "u1" }, session: { id: "s1" } }),
    );
    state.setDb(
      fakeDb({
        returningRows: [{ id: "st1" }],
      }),
    );
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    state.setFetch(((url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (String(url).includes("/user")) {
        return Promise.resolve(
          new Response(JSON.stringify({ id: 42, login: "octocat" }), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ access_token: "brand-new-token", scope: "repo" }),
          { status: 200 },
        ),
      );
    }) as unknown);
    const location = await locationOf({ state: "st", code: "cd" });
    expect(location).toContain("github-delegation=connected");
    // the token exchange was form-encoded, not JSON
    const exchange = calls.find((c) => !String(c.url).includes("/user"));
    expect(JSON.stringify(exchange?.init?.headers)).toContain(
      "application/x-www-form-urlencoded",
    );
  });
});
