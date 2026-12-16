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

import updateGiteaIntegration from "./update-gitea-integration";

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
    baseUrl: "https://gitea.example.com",
    accessToken: "tok",
    repositoryOwner: "acme",
    repositoryName: "app",
  }),
};

describe("updateGiteaIntegration parity (inline PATCH handler, pre-migration)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.set(fakeDb({}));
  });

  it("reports a missing integration as failure-as-data (route maps to 404)", async () => {
    state.set(fakeDb({ query: { integrationTable: { first: null } } }));
    const result = await updateGiteaIntegration({ boardId: "b1" });
    expect(result).toEqual({ ok: false });
  });

  it("500s on an unparseable stored config", async () => {
    state.set(
      fakeDb({
        query: { integrationTable: { first: { ...row, config: "{oops" } } },
      }),
    );
    const error = await failureOf(() =>
      updateGiteaIntegration({ boardId: "b1" }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe("Invalid integration config");
  });

  it("400s when the config validator rejects", async () => {
    state.set(
      fakeDb({
        query: {
          integrationTable: {
            first: {
              ...row,
              config: JSON.stringify({ repositoryOwner: "acme" }),
            },
          },
        },
      }),
    );
    const error = await failureOf(() =>
      updateGiteaIntegration({ boardId: "b1", isActive: true }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
  });

  it("updates in place and returns the refreshed integration with the secret", async () => {
    state.set(
      fakeDb({
        query: { integrationTable: { first: row } },
        returningRows: [],
      }),
    );
    const result = (await updateGiteaIntegration({
      boardId: "b1",
      commentTaskLinkOnGiteaIssue: false,
    })) as { ok: boolean; updated: Record<string, unknown> | null };
    expect(result.ok).toBe(true);
    expect(result.updated?.id).toBe("gi1");
    expect(result.updated?.commentTaskLinkOnGiteaIssue).toBe(true);
  });
});
