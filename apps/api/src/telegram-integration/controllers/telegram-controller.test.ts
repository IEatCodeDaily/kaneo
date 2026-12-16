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
  deleteTelegramIntegration,
  getTelegramIntegration,
  patchTelegramIntegration,
  upsertTelegramIntegration,
} from "./telegram-controller";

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
    botToken: "1234567890:ABCdefGHIjklMNOpqrsTUVwxyz012345678",
    chatId: "-100123",
    events: {},
  }),
  isActive: true,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

describe("telegram cores parity (handlers + controller, pre-migration)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.setDb(fakeDb({}));
  });

  it("get returns null when absent and maps the config when present", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    expect(await getTelegramIntegration("b1")).toBeNull();

    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const result = (await getTelegramIntegration("b1")) as Record<
      string,
      unknown
    >;
    expect(result.chatId).toBe("-100123");
    expect(result.botTokenConfigured).toBe(true);
    expect(result.maskedBotToken).toBe("1234567890:ABCd…5678");
    expect(result.threadId).toBeNull();
  });

  it("get 500s through the parse boundary on a corrupt stored config", async () => {
    state.setDb(
      fakeDb({
        query: { integrationTable: { first: { ...row, config: "{oops" } } },
      }),
    );
    const error = await failureOf(() => getTelegramIntegration("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe(
      "Stored Telegram integration configuration is invalid",
    );
  });

  it("upsert reports created vs updated from the prior row", async () => {
    state.setDb(
      fakeDb({
        query: {
          integrationTable: { first: null },
          // read-back after upsert
        },
        returningRows: [],
      }),
    );
    // No prior row and a null read-back → the 500 face.
    const error = await failureOf(() =>
      upsertTelegramIntegration({
        boardId: "b1",
        config: { botToken: "123456:abc", chatId: "1", events: {} } as never,
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(500);
    expect(error?.message).toBe(
      "Failed to load Telegram integration after save",
    );

    state.setDb(
      fakeDb({
        query: { integrationTable: { first: row } },
      }),
    );
    const result = (await upsertTelegramIntegration({
      boardId: "b1",
      config: { botToken: "123456:abc", chatId: "1", events: {} } as never,
    })) as { integration: Record<string, unknown>; updated: boolean };
    expect(result.integration.id).toBe("gi1");
    expect(result.updated).toBe(true);
  });

  it("patch 404s when missing and short-circuits when nothing changed", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() =>
      patchTelegramIntegration({ boardId: "b1", body: {} }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(404);
    expect(error?.message).toBe("Telegram integration not found");

    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const unchanged = (await patchTelegramIntegration({
      boardId: "b1",
      body: {},
    })) as { integration: Record<string, unknown>; changed: boolean };
    expect(unchanged.changed).toBe(false);
    expect(unchanged.integration.id).toBe("gi1");
  });

  it("patch 400s when the resulting config is invalid", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    const error = await failureOf(() =>
      patchTelegramIntegration({
        boardId: "b1",
        // blank botToken trims to "" → invalid per the telegram config schema
        body: { botToken: "   " },
      }),
    );
    expect(error?.status ?? error?.constructor?.status).toBe(400);
  });

  it("delete 404s when missing and returns the deleted id otherwise", async () => {
    state.setDb(fakeDb({ query: { integrationTable: { first: null } } }));
    const error = await failureOf(() => deleteTelegramIntegration("b1"));
    expect(error?.status ?? error?.constructor?.status).toBe(404);

    state.setDb(fakeDb({ query: { integrationTable: { first: row } } }));
    expect(await deleteTelegramIntegration("b1")).toEqual({
      success: true,
      deletedId: "gi1",
    });
  });
});
