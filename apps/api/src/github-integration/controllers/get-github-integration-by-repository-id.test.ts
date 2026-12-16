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

import getGithubIntegrationByRepositoryId from "./get-github-integration-by-repository-id";

const integration = {
  id: "gi1",
  repositoryOwner: "acme",
  repositoryName: "app",
};

describe("getGithubIntegrationByRepositoryId parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("returns the row keyed by owner+name", async () => {
    state.set(
      fakeDb({ query: { githubIntegrationTable: { first: integration } } }),
    );
    expect(await getGithubIntegrationByRepositoryId("acme", "app")).toEqual(
      integration,
    );
  });

  it("returns null when no row matches", async () => {
    state.set(fakeDb({ query: { githubIntegrationTable: { first: null } } }));
    expect(await getGithubIntegrationByRepositoryId("acme", "app")).toBeNull();
  });
});
