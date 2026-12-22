import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = { current: null as unknown };
  const dbHolder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
    getDb: () => dbHolder.current,
    setDb: (value: unknown) => {
      dbHolder.current = value;
    },
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.getDb();
    },
    getDatabase: state.getDb,
  };
});

vi.mock("../../plugins/github/utils/github-app", () => ({
  getGithubApp: () => state.get(),
}));

import verifyGithubInstallation from "./verify-github-installation";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const statusError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

const makeApp = ({
  installation,
  appRepo,
  installationRepo,
}: {
  installation?: () => Promise<unknown>;
  appRepo?: () => Promise<unknown>;
  installationRepo?: () => Promise<unknown>;
}) => ({
  octokit: {
    rest: {
      apps: {
        getRepoInstallation:
          installation ?? (() => Promise.reject(statusError(500, "boom"))),
      },
      repos: {
        get: appRepo ?? (() => Promise.reject(statusError(500, "boom"))),
      },
    },
  },
  getInstallationOctokit: () =>
    Promise.resolve({
      rest: {
        repos: {
          get:
            installationRepo ??
            (() => Promise.reject(statusError(500, "boom"))),
        },
      },
    }),
});

const happyInstallation = {
  id: 9,
  permissions: { issues: "write", contents: "read" },
};

describe("verifyGithubInstallation parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    state.set(null);
    state.setDb(fakeDb({ select: [{ id: 9 }] }));
  });

  it("composes the unconfigured-app 500 through the outer catch message", async () => {
    const error = await failureOf(() =>
      verifyGithubInstallation({
        userId: "u1",
        repositoryOwner: "acme",
        repositoryName: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe(
      "Failed to verify GitHub installation: GitHub app not configured",
    );
  });

  it("reports a properly installed app with permissions", async () => {
    vi.stubEnv("GITHUB_APP_NAME", "kaneo");
    state.set(
      makeApp({
        installation: () => Promise.resolve({ data: happyInstallation }),
        installationRepo: () =>
          Promise.resolve({ data: { id: 101, private: true } }),
      }),
    );
    const result = (await verifyGithubInstallation({
      userId: "u1",
      repositoryOwner: "acme",
      repositoryName: "app",
    })) as Record<string, unknown>;
    expect(result.isInstalled).toBe(true);
    expect(result.hasRequiredPermissions).toBe(true);
    expect(result.missingPermissions).toEqual([]);
    expect(result.installationId).toBe(9);
    expect(result.repositoryPrivate).toBe(true);
    expect(result.message).toBe(
      "GitHub App is properly installed and has all required permissions",
    );
    expect(result.installationUrl).toContain("/apps/kaneo/installations/new");
  });

  it("reports missing permissions without failing", async () => {
    state.set(
      makeApp({
        installation: () =>
          Promise.resolve({
            data: { id: 9, permissions: { contents: "read" } },
          }),
        installationRepo: () =>
          Promise.resolve({ data: { id: 101, private: false } }),
      }),
    );
    const result = (await verifyGithubInstallation({
      userId: "u1",
      repositoryOwner: "acme",
      repositoryName: "app",
    })) as Record<string, unknown>;
    expect(result.hasRequiredPermissions).toBe(false);
    expect(result.missingPermissions).toEqual(["issues"]);
    expect(result.message).toContain("missing required permissions: issues");
  });

  it("distinguishes an existing repo without the app installed (404 chain)", async () => {
    vi.stubEnv("GITHUB_APP_NAME", "kaneo");
    state.set(
      makeApp({
        installation: () => Promise.reject(statusError(404, "Not Found")),
        appRepo: () => Promise.resolve({ data: { id: 55 } }),
      }),
    );
    const result = (await verifyGithubInstallation({
      userId: "u1",
      repositoryOwner: "acme",
      repositoryName: "app",
    })) as Record<string, unknown>;
    expect(result.isInstalled).toBe(false);
    expect(result.repositoryExists).toBe(true);
    expect(result.message).toBe(
      "Repository exists, but the GitHub App is not installed or its account is not connected to your organization",
    );
    expect(result.installationUrl).toContain("target_id=55");
  });

  it("reports a missing repo when both lookups 404", async () => {
    state.set(
      makeApp({
        installation: () => Promise.reject(statusError(404, "Not Found")),
        appRepo: () => Promise.reject(statusError(404, "Not Found")),
      }),
    );
    const result = (await verifyGithubInstallation({
      userId: "u1",
      repositoryOwner: "acme",
      repositoryName: "app",
    })) as Record<string, unknown>;
    expect(result.repositoryExists).toBe(false);
    expect(result.message).toBe(
      "Repository does not exist, or its GitHub account is not connected to your organization",
    );
    expect(result.installationUrl).toBeUndefined();
    expect(result.settingsUrl).toBeUndefined();
  });

  it("500s with the status-led message on a non-404 recheck failure", async () => {
    state.set(
      makeApp({
        installation: () => Promise.reject(statusError(404, "Not Found")),
        appRepo: () => Promise.reject(statusError(403, "forbidden")),
      }),
    );
    const error = await failureOf(() =>
      verifyGithubInstallation({
        userId: "u1",
        repositoryOwner: "acme",
        repositoryName: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to verify GitHub installation: 403");
  });

  it("500s with the message-led text on a non-404 installation failure", async () => {
    state.set(
      makeApp({
        installation: () => Promise.reject(statusError(401, "Bad credentials")),
      }),
    );
    const error = await failureOf(() =>
      verifyGithubInstallation({
        userId: "u1",
        repositoryOwner: "acme",
        repositoryName: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe(
      "Failed to verify GitHub installation: Bad credentials",
    );
  });
});
