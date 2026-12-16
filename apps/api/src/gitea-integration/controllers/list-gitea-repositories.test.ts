import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const holder = {
    verifyToken: null as null | (() => Promise<void>),
    client: null as null | Record<string, unknown>,
  };
  return {
    getVerifyToken: () => holder.verifyToken,
    setVerifyToken: (fn: null | (() => Promise<void>)) => {
      holder.verifyToken = fn;
    },
    getClient: () => holder.client,
    setClient: (value: unknown) => {
      holder.client = value as Record<string, unknown>;
    },
  };
});

vi.mock("../../plugins/gitea/utils/gitea-api", () => ({
  verifyGiteaToken: (...args: unknown[]) =>
    (state.getVerifyToken() ?? (() => Promise.resolve()))(...(args as [])),
  createGiteaClient: () => state.getClient(),
  GiteaApiError: class GiteaApiError extends Error {},
}));

import listGiteaRepositories from "./list-gitea-repositories";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

describe("listGiteaRepositories parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setVerifyToken(null);
    state.setClient(null);
  });

  it("401s when the token check fails", async () => {
    state.setVerifyToken(() => Promise.reject(new Error("network down")));
    const error = await failureOf(() =>
      listGiteaRepositories({
        baseUrl: "https://gitea.example.com/",
        accessToken: "tok",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(401);
    expect(error?.message).toBe(
      "Invalid Gitea token or could not reach instance.",
    );
  });

  it("lists and maps repos, paginating until a short batch", async () => {
    const repo = {
      id: 1,
      name: "app",
      full_name: "acme/app",
      private: false,
      owner: { login: "acme" },
      html_url: "https://gitea.example.com/acme/app",
    };
    const listUserRepos = vi
      .fn()
      .mockResolvedValueOnce([repo])
      .mockResolvedValueOnce([]);
    state.setClient({ listUserRepos });
    const result = (await listGiteaRepositories({
      baseUrl: "https://gitea.example.com",
      accessToken: "tok",
    })) as { repositories: Array<Record<string, unknown>> };
    expect(result.repositories).toHaveLength(1);
    expect(result.repositories[0]).toMatchObject({
      id: 1,
      full_name: "acme/app",
      owner: { login: "acme" },
    });
    expect(listUserRepos).toHaveBeenCalledWith(1, 50);
  });

  it("falls back to owner.username when login is absent", async () => {
    const listUserRepos = vi.fn().mockResolvedValue([
      {
        id: 2,
        name: "dev",
        full_name: "beta/dev",
        private: true,
        owner: { username: "beta" },
        html_url: "https://gitea.example.com/beta/dev",
      },
    ]);
    state.setClient({ listUserRepos });
    const result = (await listGiteaRepositories({
      baseUrl: "https://gitea.example.com",
      accessToken: "tok",
    })) as { repositories: Array<{ owner: { login: string } }> };
    expect(result.repositories[0]?.owner).toEqual({ login: "beta" });
  });

  it("rejects on a page-fetch failure (raw pre / typed 500 post)", async () => {
    state.setClient({
      listUserRepos: vi.fn().mockRejectedValue(new Error("boom")),
    });
    const error = await failureOf(() =>
      listGiteaRepositories({
        baseUrl: "https://gitea.example.com",
        accessToken: "tok",
      }),
    );
    expect(error).toBeInstanceOf(Error);
  });
});
