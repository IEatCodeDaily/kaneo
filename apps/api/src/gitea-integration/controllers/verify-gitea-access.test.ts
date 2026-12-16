import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const holder = {
    verifyToken: null as null | (() => Promise<void>),
    client: null as null | Record<string, unknown>,
    GiteaApiError: null as
      | null
      | (new (
          status: number,
          message: string,
          kind?: string,
        ) => Error),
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
    getApiError: () => holder.GiteaApiError,
    setApiError: (
      ctor: new (status: number, message: string, kind?: string) => Error,
    ) => {
      holder.GiteaApiError = ctor;
    },
  };
});

vi.mock("../../plugins/gitea/utils/gitea-api", () => {
  class MockGiteaApiError extends Error {
    status: number;
    kind?: string;
    constructor(status: number, message: string, kind?: string) {
      super(message);
      this.status = status;
      this.kind = kind;
    }
  }
  state.setApiError(MockGiteaApiError);
  return {
    verifyGiteaToken: (...args: unknown[]) =>
      (state.getVerifyToken() ?? (() => Promise.resolve()))(...(args as [])),
    createGiteaClient: () => state.getClient(),
    GiteaApiError: MockGiteaApiError,
  };
});

import verifyGiteaAccess from "./verify-gitea-access";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const apiError = (status: number, message: string, kind?: string) =>
  new (state.getApiError()!)(status, message, kind);

const input = {
  baseUrl: "https://gitea.example.com",
  accessToken: "tok",
  repositoryOwner: "acme",
  repositoryName: "app",
};

describe("verifyGiteaAccess parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setVerifyToken(null);
    state.setClient(null);
  });

  it("treats a 404 from /user as not-a-gitea-instance", async () => {
    state.setVerifyToken(() => Promise.reject(apiError(404, "Not Found")));
    const result = (await verifyGiteaAccess(input)) as Record<string, unknown>;
    expect(result.isInstalled).toBe(false);
    expect(result.failureReason).toBe("not_a_gitea_instance");
    expect(result.message).toBe("The URL does not point to a Gitea instance.");
  });

  it("reports write access when the repo grants admin", async () => {
    state.setClient({
      getRepo: () =>
        Promise.resolve({
          private: false,
          permissions: { admin: true, push: true },
        }),
    });
    const result = (await verifyGiteaAccess(input)) as Record<string, unknown>;
    expect(result).toEqual({
      isInstalled: true,
      hasRequiredPermissions: true,
      repositoryExists: true,
      repositoryPrivate: false,
      missingPermissions: [],
      message: "Token can access the repository.",
      failureReason: null,
    });
  });

  it("warns when the token lacks issue write access", async () => {
    state.setClient({
      getRepo: () =>
        Promise.resolve({ private: true, permissions: { push: false } }),
    });
    const result = (await verifyGiteaAccess(input)) as Record<string, unknown>;
    expect(result.hasRequiredPermissions).toBe(false);
    expect(result.missingPermissions).toEqual(["issues (write)"]);
  });

  it("reports a redirect as its own failure reason", async () => {
    state.setClient({
      getRepo: () => Promise.reject(apiError(302, "moved", "REDIRECT")),
    });
    const result = (await verifyGiteaAccess(input)) as Record<string, unknown>;
    expect(result.failureReason).toBe("redirected");
    expect(result.message).toContain("redirected (HTTP 302)");
  });

  it("treats INVALID_JSON as not-a-gitea-instance", async () => {
    state.setClient({
      getRepo: () => Promise.reject(apiError(200, "html", "INVALID_JSON")),
    });
    const result = (await verifyGiteaAccess(input)) as Record<string, unknown>;
    expect(result.failureReason).toBe("not_a_gitea_instance");
  });

  it("maps a 404 repo lookup to repository_not_found", async () => {
    state.setClient({
      getRepo: () => Promise.reject(apiError(404, "Not Found")),
    });
    const result = (await verifyGiteaAccess(input)) as Record<string, unknown>;
    expect(result.failureReason).toBe("repository_not_found");
    expect(result.message).toBe(
      "Repository not found or not accessible with this token.",
    );
  });

  it("401s on an unauthorized repo lookup", async () => {
    state.setClient({
      getRepo: () => Promise.reject(apiError(401, "denied")),
    });
    const error = await failureOf(() => verifyGiteaAccess(input));
    expect(error?.status ?? error?.constructor?.status).toBe(401);
    expect(error?.message).toBe("Invalid Gitea token or unauthorized.");
  });

  it("500s with the raw message on anything else", async () => {
    state.setClient({
      getRepo: () => Promise.reject(apiError(503, "upstream down")),
    });
    const error = await failureOf(() => verifyGiteaAccess(input));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("upstream down");
  });
});
