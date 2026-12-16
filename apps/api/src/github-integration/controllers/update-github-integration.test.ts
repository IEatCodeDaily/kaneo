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

import updateGithubIntegration from "./update-github-integration";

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
  isActive: true,
  config: JSON.stringify({
    repositoryOwner: "acme",
    repositoryName: "app",
    installationId: 5,
  }),
};

describe("updateGithubIntegration parity (inline PATCH handler, pre-migration)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("reports a missing integration as failure-as-data (route maps to 404)", async () => {
    state.set(fakeDb({ query: { integrationTable: { first: null } } }));
    const result = await updateGithubIntegration({ boardId: "b1" });
    expect(result).toEqual({ ok: false });
  });

  it("500s on an unparseable stored config", async () => {
    state.set(
      fakeDb({
        query: {
          integrationTable: { first: { ...row, config: "{oops" } },
        },
      }),
    );
    const error = await failureOf(() =>
      updateGithubIntegration({ boardId: "b1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Invalid integration config");
  });

  it("400s when the config validator rejects (installationId required by the schema)", async () => {
    const badRow = {
      ...row,
      config: JSON.stringify({
        repositoryOwner: "acme",
        repositoryName: "app",
      }),
    };
    state.set(
      fakeDb({
        query: { integrationTable: { first: badRow } },
      }),
    );
    const error = await failureOf(() =>
      updateGithubIntegration({ boardId: "b1", isActive: true }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toContain("installationId");
  });

  it("updates in place and returns the refreshed integration", async () => {
    state.set(
      fakeDb({
        query: {
          integrationTable: { first: row },
          boardTable: { first: null },
        },
        returningRows: [],
      }),
    );
    const result = (await updateGithubIntegration({
      boardId: "b1",
      isActive: true,
    })) as { ok: boolean; updated: Record<string, unknown> | null };
    expect(result.ok).toBe(true);
    // The post-update read finds the row again (fakeDb replays the canned row).
    expect(result.updated?.id).toBe("gi1");
    expect(result.updated?.isActive).toBe(true);
  });
});
