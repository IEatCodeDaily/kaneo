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

import createGithubIntegration from "./create-github-integration";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const app = (installationId?: number) => ({
  octokit: {
    rest: {
      apps: {
        getRepoInstallation: installationId
          ? vi.fn().mockResolvedValue({ data: { id: installationId } })
          : vi.fn().mockRejectedValue(new Error("Not Found")),
      },
    },
  },
});

const board = { id: "b1", organizationId: "o1" };
const otherBoardIntegration = {
  id: "gi9",
  boardId: "b-other",
  config: JSON.stringify({ repositoryOwner: "acme", repositoryName: "app" }),
};

describe("createGithubIntegration parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(null);
    state.setDb(fakeDb({}));
  });

  it("500s when the GitHub app is not configured", async () => {
    const error = await failureOf(() =>
      createGithubIntegration({
        boardId: "b1",
        repositoryOwner: "acme",
        repositoryName: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("GitHub app not configured");
  });

  it("404s when the board is missing", async () => {
    state.set(app(5));
    state.setDb(fakeDb({ query: { boardTable: { first: null } } }));
    const error = await failureOf(() =>
      createGithubIntegration({
        boardId: "b1",
        repositoryOwner: "acme",
        repositoryName: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("409s when the repo is already linked to another board", async () => {
    state.set(app(5));
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { many: [otherBoardIntegration] },
          organizationGithubInstallationTable: { first: { id: "link" } },
        },
      }),
    );
    const error = await failureOf(() =>
      createGithubIntegration({
        boardId: "b1",
        repositoryOwner: "acme",
        repositoryName: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      "Repository acme/app is already linked to another board",
    );
  });

  it("skips integrations with unparseable configs during the conflict check", async () => {
    state.set(app(5));
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: {
            many: [{ id: "gi8", boardId: "b-x", config: "{oops" }],
          },
          organizationGithubInstallationTable: { first: { id: "link" } },
        },
      }),
    );
    const result = (await createGithubIntegration({
      boardId: "b1",
      repositoryOwner: "acme",
      repositoryName: "app",
    })) as { id: string; installationId: number };
    expect(result.installationId).toBe(5);
  });

  it("updates the existing integration in place", async () => {
    state.set(app(5));
    const existing = {
      id: "gi1",
      boardId: "b1",
      config: "{}",
      isActive: false,
    };
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: existing, many: [] },
          organizationGithubInstallationTable: { first: { id: "link" } },
        },
        returningRows: [
          {
            id: "gi1",
            boardId: "b1",
            isActive: true,
            createdAt: new Date(0),
            updatedAt: new Date(1),
          },
        ],
      }),
    );
    const result = (await createGithubIntegration({
      boardId: "b1",
      repositoryOwner: "acme",
      repositoryName: "app",
    })) as Record<string, unknown>;
    expect(result).toEqual({
      id: "gi1",
      boardId: "b1",
      repositoryOwner: "acme",
      repositoryName: "app",
      installationId: 5,
      isActive: true,
      createdAt: new Date(0),
      updatedAt: new Date(1),
    });
  });

  it("inserts a new integration", async () => {
    state.set(app(5));
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: null, many: [] },
          organizationGithubInstallationTable: { first: { id: "link" } },
        },
        returningRows: [
          {
            id: "gi2",
            boardId: "b1",
            isActive: true,
            createdAt: new Date(0),
            updatedAt: new Date(1),
          },
        ],
      }),
    );
    const result = (await createGithubIntegration({
      boardId: "b1",
      repositoryOwner: "acme",
      repositoryName: "app",
    })) as Record<string, unknown>;
    expect(result).toEqual({
      id: "gi2",
      boardId: "b1",
      repositoryOwner: "acme",
      repositoryName: "app",
      installationId: 5,
      isActive: true,
      createdAt: new Date(0),
      updatedAt: new Date(1),
    });
  });

  it("400s when the GitHub app is not installed on the repo", async () => {
    state.set(app());
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: null, many: [] },
          organizationGithubInstallationTable: { first: { id: "link" } },
        },
      }),
    );
    const error = await failureOf(() =>
      createGithubIntegration({
        boardId: "b1",
        repositoryOwner: "acme",
        repositoryName: "app",
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toContain("not connected to this organization");
  });
});
