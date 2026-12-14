import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

const getUsableDelegatedToken = vi.hoisted(() =>
  vi.fn(async (_userId: string) => null as string | null),
);

vi.mock("../../github-delegation", () => ({ getUsableDelegatedToken }));

const paginate = vi.hoisted(() =>
  vi.fn(async () => [] as unknown[]),
);

vi.mock("octokit", () => ({
  Octokit: class {
    rest = {
      apps: { listInstallationsForAuthenticatedUser: vi.fn() },
    };
    paginate = paginate;
  },
}));

import {
  listAdministeredInstallations,
  toInstallationResponse,
} from "./list-administered-installations";

describe("listAdministeredInstallations parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUsableDelegatedToken.mockResolvedValue(null);
    paginate.mockResolvedValue([]);
  });

  it("returns [] when no delegated token is available", async () => {
    expect(
      await listAdministeredInstallations({
        organizationId: "o-1",
        userId: "u-1",
      }),
    ).toEqual([]);
    expect(getUsableDelegatedToken).toHaveBeenCalledWith("u-1");
  });

  it("paginates the acting user's installations", async () => {
    getUsableDelegatedToken.mockResolvedValue("gh-token");
    paginate.mockResolvedValue([
      {
        id: 42,
        account: { id: 7, login: "nevr", type: "Organization" },
        repository_selection: "selected",
        permissions: { contents: "read" },
      },
    ]);
    const installations = await listAdministeredInstallations({
      organizationId: "o-1",
      userId: "u-1",
    });
    expect(installations).toHaveLength(1);
    const [first] = installations;
    if (!first) throw new Error("expected one installation");
    expect(toInstallationResponse(first)).toEqual({
      installationId: 42,
      accountId: 7,
      accountLogin: "nevr",
      accountType: "Organization",
      accountAvatarUrl: undefined,
      repositorySelection: "selected",
      permissions: { contents: "read" },
    });
  });
});
