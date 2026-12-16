import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = {
    db: {} as unknown,
    verifyToken: null as null | (() => Promise<void>),
    client: null as null | Record<string, unknown>,
    GiteaApiError: null as
      | null
      | (new (
          status: number,
          message: string,
        ) => Error),
  };
  return {
    getDb: () => holder.db,
    setDb: (value: unknown) => {
      holder.db = value;
    },
    getVerifyToken: () => holder.verifyToken,
    setVerifyToken: (fn: null | (() => Promise<void>)) => {
      holder.verifyToken = fn;
    },
    getClient: () => holder.client,
    setClient: (value: unknown) => {
      holder.client = value as Record<string, unknown>;
    },
    getApiError: () => holder.GiteaApiError,
    setApiError: (ctor: new (status: number, message: string) => Error) => {
      holder.GiteaApiError = ctor;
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

vi.mock("../../plugins/gitea/utils/gitea-api", () => {
  class MockGiteaApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  state.setApiError(MockGiteaApiError);
  return {
    verifyGiteaToken: () =>
      (state.getVerifyToken() ?? (() => Promise.resolve()))(),
    createGiteaClient: () => state.getClient(),
    GiteaApiError: MockGiteaApiError,
  };
});

import createGiteaIntegration from "./create-gitea-integration";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const apiError = (status: number, message: string) =>
  new (state.getApiError()!)(status, message);

const board = { id: "b1", organizationId: "o1" };
const input = {
  boardId: "b1",
  baseUrl: "https://gitea.example.com",
  accessToken: "tok" as string | undefined,
  repositoryOwner: "acme",
  repositoryName: "app",
};

const okClient = () => ({
  getRepo: () => Promise.resolve({ id: 1 }),
});

describe("createGiteaIntegration parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setVerifyToken(null);
    state.setClient(okClient());
    state.setDb(fakeDb({ query: { boardTable: { first: null } } }));
  });

  it("404s when the board is missing", async () => {
    const error = await failureOf(() => createGiteaIntegration(input));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Board not found");
  });

  it("400s when no token is available anywhere", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: null },
        },
      }),
    );
    const error = await failureOf(() =>
      createGiteaIntegration({ ...input, accessToken: undefined }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("Personal access token is required");
  });

  it("reuses the stored token when the request omits it", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: {
            first: {
              id: "gi1",
              boardId: "b1",
              isActive: true,
              config: JSON.stringify({
                baseUrl: "https://gitea.example.com",
                accessToken: "stored-token",
              }),
            },
            many: [],
          },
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
    const result = (await createGiteaIntegration({
      ...input,
      accessToken: undefined,
    })) as Record<string, unknown>;
    expect(result.webhookSecret).toBeTruthy();
    expect(result.baseUrl).toBe("https://gitea.example.com");
  });

  it("maps GiteaApiError 404 to a 404 face with the client message", async () => {
    state.setVerifyToken(() => Promise.reject(apiError(404, "repo gone")));
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: null },
        },
      }),
    );
    const error = await failureOf(() => createGiteaIntegration(input));
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("repo gone");
  });

  it("maps GiteaApiError 500 down to a 400 face", async () => {
    state.setVerifyToken(() => Promise.reject(apiError(500, "upstream")));
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: null },
        },
      }),
    );
    const error = await failureOf(() => createGiteaIntegration(input));
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toBe("upstream");
  });

  it("409s when another active board links the same instance repo", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: {
            first: null,
            many: [
              {
                id: "gi9",
                boardId: "b-other",
                isActive: true,
                config: JSON.stringify({
                  baseUrl: "https://gitea.example.com",
                  repositoryOwner: "acme",
                  repositoryName: "app",
                }),
              },
            ],
          },
        },
      }),
    );
    const error = await failureOf(() => createGiteaIntegration(input));
    expect(error?.status ?? error?.constructor?.status).toBe(409);
    expect(error?.message).toBe(
      "Repository acme/app on this Gitea instance is already linked to another board",
    );
  });

  it("inserts a new integration when none exists", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: { first: null, many: [] },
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
    const result = (await createGiteaIntegration(input)) as Record<
      string,
      unknown
    >;
    expect(result).toMatchObject({
      id: "gi2",
      boardId: "b1",
      baseUrl: "https://gitea.example.com",
      repositoryOwner: "acme",
      repositoryName: "app",
      isActive: true,
    });
  });

  it("preserves the previous webhook secret on update", async () => {
    state.setDb(
      fakeDb({
        query: {
          boardTable: { first: board },
          integrationTable: {
            first: {
              id: "gi1",
              boardId: "b1",
              isActive: true,
              config: JSON.stringify({
                baseUrl: "https://gitea.example.com",
                accessToken: "stored-token",
                webhookSecret: "keep-me",
              }),
            },
            many: [],
          },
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
    const result = (await createGiteaIntegration({
      ...input,
      accessToken: undefined,
    })) as Record<string, unknown>;
    expect(result.webhookSecret).toBe("keep-me");
  });
});
