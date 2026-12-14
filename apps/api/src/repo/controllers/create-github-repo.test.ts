import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  getInstallationOctokit: vi.fn(),
  createRepo: vi.fn(),
}));

vi.mock("../../plugins/github/utils/github-app", () => ({
  getInstallationOctokit: mocks.getInstallationOctokit,
}));

vi.mock("./create-repo", () => ({
  default: mocks.createRepo,
  createRepoEffect: (...args: unknown[]) =>
    Effect.promise(() => mocks.createRepo(...args)),
}));

const state = vi.hoisted(() => {
  const holder = { current: {} as unknown };
  return {
    get: () => holder.current,
    set: (value: unknown) => {
      holder.current = value;
    },
  };
});

vi.mock("../../database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get default() {
      return state.get();
    },
    getDatabase: state.get,
  };
});

import { createGithubRepo } from "./create-github-repo";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
});

describe("createGithubRepo parity", () => {
  it("400s when the installation is not connected to the organization", async () => {
    state.set(
      fakeDb({
        query: { organizationGithubInstallationTable: { first: undefined } },
      }),
    );
    const error = await failureOf(() =>
      createGithubRepo({
        organizationId: "o1",
        installationId: 42,
        owner: "acme",
        name: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe(
      "GitHub account is not connected to this organization",
    );
  });

  it("404s when the repo is not available to the installation", async () => {
    state.set(
      fakeDb({
        query: { organizationGithubInstallationTable: { first: { id: "c1" } } },
      }),
    );
    mocks.getInstallationOctokit.mockResolvedValue({
      rest: {
        repos: {
          get: vi
            .fn()
            .mockRejectedValue(Object.assign(new Error("no"), { status: 404 })),
        },
      },
    });
    const error = await failureOf(() =>
      createGithubRepo({
        organizationId: "o1",
        installationId: 42,
        owner: "acme",
        name: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe(
      "Repository is not available to this GitHub account",
    );
  });

  it("reads the repo through the installation and creates the mirror row", async () => {
    state.set(
      fakeDb({
        query: { organizationGithubInstallationTable: { first: { id: "c1" } } },
      }),
    );
    const created = { id: "repo1" };
    mocks.getInstallationOctokit.mockResolvedValue({
      rest: {
        repos: {
          get: vi.fn().mockResolvedValue({
            data: {
              owner: { login: "acme" },
              name: "app",
              html_url: "u1",
              id: 9,
              description: "d",
              default_branch: "main",
              private: true,
            },
          }),
        },
      },
    });
    mocks.createRepo.mockResolvedValue(created);
    const result = await createGithubRepo({
      organizationId: "o1",
      installationId: 42,
      owner: "acme",
      name: "app",
    });
    expect(result).toEqual(created);
    expect(mocks.createRepo).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "github",
        externalId: "9",
        config: { installationId: 42 },
      }),
    );
  });
});
