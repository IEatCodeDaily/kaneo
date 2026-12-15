import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const mocks = vi.hoisted(() => ({
  syncRepo: vi.fn(),
}));

vi.mock("./sync-gitea-repo", () => ({
  syncRepo: mocks.syncRepo,
  // Post-migration the core consumes the Effect twin; both paths funnel
  // through the one spy so the pins hold on either side.
  syncRepoEffect: (...args: unknown[]) => {
    mocks.syncRepo(...args);
    return Effect.succeed(true);
  },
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

import {
  getWebhookRepoSlug,
  syncGiteaWebhookPayload,
  syncGitHubWebhookPayload,
  syncRepoFromWebhook,
} from "./webhook-sync";

const activeRepo = {
  id: "r1",
  provider: "github",
  owner: "acme",
  name: "app",
  isActive: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  state.set(fakeDb({}));
  mocks.syncRepo.mockResolvedValue({ issues: 1, pullRequests: 1 });
});

describe("getWebhookRepoSlug parity", () => {
  it("extracts owner and name from a webhook payload", () => {
    expect(
      getWebhookRepoSlug({
        repository: { name: "app", owner: { login: "acme" } },
      }),
    ).toEqual({ owner: "acme", name: "app" });
    expect(
      getWebhookRepoSlug({
        repository: { name: "app", owner: { username: "bob" } },
      }),
    ).toEqual({ owner: "bob", name: "app" });
  });

  it("returns undefined for malformed payloads", () => {
    expect(getWebhookRepoSlug(null)).toBeUndefined();
    expect(getWebhookRepoSlug({})).toBeUndefined();
    expect(getWebhookRepoSlug({ repository: { name: 1 } })).toBeUndefined();
  });
});

describe("syncRepoFromWebhook parity", () => {
  it("returns false when the repo is missing or inactive", async () => {
    state.set(fakeDb({ query: { repoTable: { first: undefined } } }));
    expect(
      await syncRepoFromWebhook({
        provider: "github",
        owner: "acme",
        name: "app",
      }),
    ).toBe(false);
    state.set(
      fakeDb({
        query: { repoTable: { first: { ...activeRepo, isActive: false } } },
      }),
    );
    expect(
      await syncRepoFromWebhook({
        provider: "github",
        owner: "acme",
        name: "app",
      }),
    ).toBe(false);
    expect(mocks.syncRepo).not.toHaveBeenCalled();
  });

  it("refreshes the mirror of the first matching active repo", async () => {
    state.set(fakeDb({ query: { repoTable: { first: activeRepo } } }));
    expect(
      await syncRepoFromWebhook({
        provider: "github",
        owner: "acme",
        name: "app",
      }),
    ).toBe(true);
    expect(mocks.syncRepo).toHaveBeenCalledWith("r1");
  });
});

describe("webhook payload boundaries", () => {
  it("sync the GitHub mirror when a slug resolves", async () => {
    state.set(fakeDb({ query: { repoTable: { first: activeRepo } } }));
    const payload = { repository: { name: "app", owner: { login: "acme" } } };
    expect(await syncGitHubWebhookPayload(payload)).toBe(true);
    expect(mocks.syncRepo).toHaveBeenCalledWith("r1");
  });

  it("sync the Gitea mirror when a slug resolves", async () => {
    state.set(fakeDb({ query: { repoTable: { first: activeRepo } } }));
    const payload = { repository: { name: "app", owner: { username: "bob" } } };
    expect(await syncGiteaWebhookPayload(payload)).toBe(true);
    expect(mocks.syncRepo).toHaveBeenCalledWith("r1");
  });

  it("ignore payloads without a repository slug", async () => {
    expect(await syncGitHubWebhookPayload({})).toBe(false);
    expect(await syncGiteaWebhookPayload(null)).toBe(false);
    expect(mocks.syncRepo).not.toHaveBeenCalled();
  });
});
