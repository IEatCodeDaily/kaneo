import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../effect/test";

const state = vi.hoisted(() => {
  const holder = { db: {} as unknown };
  return {
    getDb: () => holder.db,
    setDb: (value: unknown) => {
      holder.db = value;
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

import {
  deleteSlackIntegration,
  getSlackIntegration,
  saveSlackIntegration,
  updateSlackIntegration,
} from "./slack-controller";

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
    webhookUrl: "https://hooks.slack.com/services/T00/B00/XXXXXXXXXXXXXXXX",
    channelName: "#alerts",
    events: { taskCreated: true },
  }),
  isActive: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

const config = {
  webhookUrl: "https://hooks.slack.com/services/T00/B00/XXXXXXXXXXXXXXXX",
  channelName: "#alerts",
  events: undefined,
};

describe("slack cores parity (inline handlers, pre-migration)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setDb(fakeDb({}));
  });

  it("get returns null when absent and maps the config when present", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    expect(await getSlackIntegration("b1")).toBeNull();

    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await getSlackIntegration("b1")) as Record<string, unknown>;
    expect(result.channelName).toBe("#alerts");
    expect(result.webhookConfigured).toBe(true);
    expect(String(result.maskedWebhookUrl)).toContain("…");
    expect((result.events as Record<string, boolean>).taskCreated).toBe(true);
  });

  it("save 400s with joined validation errors", async () => {
    const error = await failureOf(() =>
      saveSlackIntegration({
        boardId: "b1",
        config: { ...config, webhookUrl: "https://example.com/nope" },
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
  });

  it("save updates when a row exists (pre-migration find-then-update)", async () => {
    state.setDb(
      fakeDb({
        query: { integrationTable: { first: row } },
        returningRows: [],
      }),
    );
    const result = (await saveSlackIntegration({
      boardId: "b1",
      config,
    })) as Record<string, unknown>;
    expect(result?.id).toBe("gi1");
    expect(result?.isActive).toBe(true);
  });

  it("update 404s when missing", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() =>
      updateSlackIntegration({ boardId: "b1", body: {} }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Slack integration not found");
  });

  it("update merges onto the current config", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await updateSlackIntegration({
      boardId: "b1",
      body: { channelName: null, events: { taskDeleted: true } },
    })) as Record<string, unknown>;
    expect(result.id).toBe("gi1");
  });

  it("delete 404s when missing and succeeds otherwise", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() => deleteSlackIntegration("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);

    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    expect(await deleteSlackIntegration("b1")).toEqual({ success: true });
  });
});
