import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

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

import getGithubIntegration from "./get-github-integration";

const failureOf = async (run: () => Promise<unknown>) =>
  run().then(
    () => null,
    (error: {
      status?: number;
      constructor?: { status?: number };
      message?: string;
    }) => error,
  );

const row = {
  id: "gi1",
  boardId: "b1",
  config: JSON.stringify({
    repositoryOwner: "acme",
    repositoryName: "app",
    installationId: 42,
    commentTaskLinkOnGitHubIssue: false,
  }),
  isActive: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

describe("getGithubIntegration parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns null when no integration exists for the board", async () => {
    state.set(fakeDb({ query: { integrationTable: { first: null } } }));
    expect(await getGithubIntegration("b1")).toBeNull();
  });

  it("maps the stored config with defaults applied", async () => {
    state.set(fakeDb({ query: { integrationTable: { first: row } } }));
    expect(await getGithubIntegration("b1")).toEqual({
      id: "gi1",
      boardId: "b1",
      repositoryOwner: "acme",
      repositoryName: "app",
      installationId: 42,
      branchPattern: "{slug}-{number}",
      commentTaskLinkOnGitHubIssue: false,
      isActive: true,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
  });

  it("rejects on an unparseable stored config (raw SyntaxError pre / typed 500 post)", async () => {
    state.set(
      fakeDb({
        query: {
          integrationTable: { first: { ...row, config: "{oops" } },
        },
      }),
    );
    const error = await failureOf(() => getGithubIntegration("b1"));
    expect(error).toBeInstanceOf(Error);
    expect(error?.message?.length).toBeGreaterThan(0);
  });
});
