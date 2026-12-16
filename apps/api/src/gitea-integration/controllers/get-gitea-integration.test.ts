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

import getGiteaIntegration from "./get-gitea-integration";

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
    baseUrl: "https://gitea.example.com",
    accessToken: "tokensesecret",
    repositoryOwner: "acme",
    repositoryName: "app",
    webhookSecret: "s3cret",
  }),
  isActive: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

describe("getGiteaIntegration parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    state.set(fakeDb({}));
  });

  it("returns null when no integration exists for the board", async () => {
    state.set(fakeDb({ query: { integrationTable: { first: null } } }));
    expect(await getGiteaIntegration("b1")).toBeNull();
  });

  it("maps the config with a masked token and webhook url", async () => {
    state.set(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await getGiteaIntegration("b1")) as Record<string, unknown>;
    expect(result.maskedAccessToken).toBe("toke••••••cret");
    expect(result.webhookSecret).toBe("");
    expect(String(result.webhookUrl)).toContain(
      "/gitea-integration/webhook/gi1",
    );
    expect(result.branchPattern).toBe("{slug}-{number}");
    expect(result.commentTaskLinkOnGiteaIssue).toBe(true);
  });

  it("includes the webhook secret only when requested", async () => {
    state.set(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await getGiteaIntegration("b1", true)) as Record<
      string,
      unknown
    >;
    expect(result.webhookSecret).toBe("s3cret");
  });

  it("rejects on an unparseable stored config (raw SyntaxError pre / typed 500 post)", async () => {
    state.set(
      fakeDb({
        query: { integrationTable: { first: { ...row, config: "{oops" } } },
      }),
    );
    const error = await failureOf(() => getGiteaIntegration("b1"));
    expect(error).toBeInstanceOf(Error);
    expect((error as { cause?: unknown }).cause).toBeInstanceOf(Error);
  });
});
