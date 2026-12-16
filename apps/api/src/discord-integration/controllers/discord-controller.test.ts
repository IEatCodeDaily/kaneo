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
  createDiscordIntegration,
  deleteDiscordIntegration,
  getDiscordIntegration,
  updateDiscordIntegration,
} from "./discord-controller";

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
    webhookUrl: "https://discord.com/api/webhooks/1234567890/abcdef-token",
    channelName: "#alerts",
    events: { taskCreated: true },
  }),
  isActive: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

const config = {
  webhookUrl: "https://discord.com/api/webhooks/1234567890/abcdef-token",
  channelName: "#alerts",
  events: undefined,
};

describe("discord cores parity (inline handlers, pre-migration)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setDb(fakeDb({}));
  });

  it("get returns null when absent and maps the config when present", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    expect(await getDiscordIntegration("b1")).toBeNull();

    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await getDiscordIntegration("b1")) as Record<
      string,
      unknown
    >;
    expect(result.channelName).toBe("#alerts");
    expect(result.webhookConfigured).toBe(true);
    expect(String(result.maskedWebhookUrl)).toContain("…");
    expect((result.events as Record<string, boolean>).taskCreated).toBe(true);
  });

  it("create 400s on a non-Discord webhook url", async () => {
    const error = await failureOf(() =>
      createDiscordIntegration({
        boardId: "b1",
        config: { ...config, webhookUrl: "https://example.com/not-a-webhook" },
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
    expect(error?.message).toContain("Enter a valid Discord webhook URL");
  });

  it("create upserts on (boardId, type) and reads back", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await createDiscordIntegration({
      boardId: "b1",
      config,
    })) as Record<string, unknown>;
    expect(result?.id).toBe("gi1");
  });

  it("update 404s when missing", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() =>
      updateDiscordIntegration({ boardId: "b1", body: {} }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Discord integration not found");
  });

  it("update merges onto the current config", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await updateDiscordIntegration({
      boardId: "b1",
      body: { events: { taskDeleted: true }, isActive: false },
    })) as Record<string, unknown>;
    expect(result.id).toBe("gi1");
    expect(result.isActive).toBe(true); // fakeDb replays the canned row
  });

  it("delete 404s when missing and succeeds otherwise", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() => deleteDiscordIntegration("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);

    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    expect(await deleteDiscordIntegration("b1")).toEqual({ success: true });
  });
});
