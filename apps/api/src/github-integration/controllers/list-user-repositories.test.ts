import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const holder = { current: null as null | { octokit: unknown } };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value as null | { octokit: unknown };
    },
  };
});

vi.mock("../../plugins/github/utils/github-app", () => ({
  getGithubApp: () => state.get(),
}));

import listUserRepositories from "./list-user-repositories";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const installation = (id: number, login: string) => ({
  id,
  account: { login, type: "Organization" },
});

const repo = (id: number, fullName: string, updatedAt: string) => ({
  id,
  name: fullName.split("/")[1],
  full_name: fullName,
  private: false,
  owner: {
    login: fullName.split("/")[0],
    avatar_url: "",
    type: "Organization",
  },
  description: null,
  html_url: `https://github.com/${fullName}`,
  permissions: { admin: true, push: true, pull: true },
  updated_at: updatedAt,
});

const makeApp = (octokit: unknown) => ({
  octokit,
  getInstallationOctokit: (installationId: number) =>
    Promise.resolve({
      rest: { apps: { listReposAccessibleToInstallation: vi.fn() } },
      paginate: (_method: unknown, params: { per_page: number }) =>
        Promise.resolve(
          installationId === 1
            ? [repo(11, "acme/app", "2026-01-01T00:00:00Z")]
            : [repo(12, "beta/dev", "2026-02-01T00:00:00Z")],
        ),
    }),
});

describe("listUserRepositories parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(null);
  });

  it("500s when the GitHub app is not configured", async () => {
    const error = await failureOf(() => listUserRepositories());
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("GitHub app not configured");
  });

  it("lists, dedupes and sorts repositories across installations", async () => {
    const listInstallations = vi.fn().mockResolvedValue({
      data: [installation(1, "acme"), installation(2, "beta")],
    });
    state.set(
      makeApp({ rest: { apps: { listInstallations } } }) as unknown as {
        octokit: unknown;
      },
    );
    const result = (await listUserRepositories()) as {
      repositories: Array<{ id: number; installation_id: number }>;
      installations: Array<{ id: number; repositories: string[] }>;
      total: number;
    };
    // Most recently updated first: beta (2026-02-01) before acme (2026-01-01).
    expect(result.repositories.map((r) => r.id)).toEqual([12, 11]);
    expect(result.total).toBe(2);
    expect(result.repositories[0]?.installation_id).toBe(2);
    expect(result.installations.map((i) => i.repositories)).toEqual([
      ["acme/app"],
      ["beta/dev"],
    ]);
  });

  it("keeps the installation listed when its repo fetch fails", async () => {
    const listInstallations = vi
      .fn()
      .mockResolvedValue({ data: [installation(7, "ghost")] });
    const app = makeApp({ rest: { apps: { listInstallations } } });
    (app as { getInstallationOctokit: unknown }).getInstallationOctokit = () =>
      Promise.reject(new Error("revoked"));
    state.set(app as unknown as { octokit: unknown });
    const result = (await listUserRepositories()) as {
      repositories: unknown[];
      installations: Array<{ id: number; repositories: string[] }>;
    };
    expect(result.repositories).toEqual([]);
    expect(result.installations).toEqual([
      {
        id: 7,
        account: { login: "ghost", type: "Organization" },
        repositories: [],
      },
    ]);
  });

  it("500s with the stable message when listing installations fails", async () => {
    const listInstallations = vi
      .fn()
      .mockRejectedValue(new Error("rate limited"));
    state.set(
      makeApp({ rest: { apps: { listInstallations } } }) as unknown as {
        octokit: unknown;
      },
    );
    const error = await failureOf(() => listUserRepositories());
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Failed to fetch repositories from GitHub");
  });
});
